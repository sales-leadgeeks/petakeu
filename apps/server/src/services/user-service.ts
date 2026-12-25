import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { AppError } from '../utils/app-error';

import {
  createInviteLink,
  createResetLink,
  normaliseEmail,
  sendInvite,
  sendResetLink,
} from './account-service';
import { withdrawLostAccess } from './access-change';
import { sendMail } from './mailer';
import { onlyThroughProvider } from './provider-only';
import { endAllSessions } from './session-service';

import type { PoolClient } from 'pg';
import type { AccountRole } from '../types/auth';
import type { LinkDelivery, ManagedUser, OpenInvite } from '../types/user';
import type { NewInvite } from './account-service';

type Queryable = Pick<PoolClient, 'query'>;

/** `[{regionId, name, level}]` for the regions whose ids the subquery returns. */
export const regionsJson = (ids: string) => `COALESCE((
  SELECT json_agg(json_build_object('regionId', r.id, 'name', r.name, 'level', r.level) ORDER BY r.level, r.name)
    FROM regions r WHERE r.id IN (${ids})), '[]')`;

const USER_SELECT = `
  SELECT u.id::text AS id, u.email, u.name, u.role, u.disabled_at IS NOT NULL AS disabled,
         u.totp_enabled_at IS NOT NULL AS "twoFactor",
         EXISTS (SELECT 1 FROM user_identities i WHERE i.user_id = u.id) AS sso,
         u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt",
         (SELECT COUNT(*)::int FROM user_sessions s
           WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > NOW()) AS "activeSessions",
         ${regionsJson('SELECT region_id FROM user_region_scopes WHERE user_sub = u.id::text')} AS regions
    FROM users u`;

export async function listUsers(): Promise<ManagedUser[]> {
  return (await getPgPool().query<ManagedUser>(`${USER_SELECT} ORDER BY u.disabled_at IS NOT NULL, lower(u.name), u.id`)).rows;
}

export async function getUser(id: string, client: Queryable = getPgPool()): Promise<ManagedUser> {
  const { rows } = await client.query<ManagedUser>(`${USER_SELECT} WHERE u.id = $1`, [id]);
  if (!rows[0]) throw new AppError('Pengguna tidak ditemukan', 404);
  return rows[0];
}

export async function listOpenInvites(): Promise<OpenInvite[]> {
  const { rows } = await getPgPool().query<OpenInvite>(
    `SELECT i.id::text AS id, i.email, i.name, i.role, user_display_name(i.created_by) AS "invitedBy",
            i.created_at AS "createdAt", i.expires_at AS "expiresAt", i.expires_at <= NOW() AS expired,
            ${regionsJson('SELECT unnest(i.region_ids)')} AS regions
       FROM user_invites i
      WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL
      ORDER BY i.created_at DESC, i.id`,
  );
  return rows;
}

export async function assertRegionsExist(client: Queryable, regionIds: readonly string[]): Promise<void> {
  const { rows } = await client.query<{ id: string }>('SELECT id::text AS id FROM regions WHERE id = ANY($1::uuid[])', [regionIds]);
  const known = new Set(rows.map((row) => row.id));
  const missing = regionIds.filter((id) => !known.has(id));
  if (missing.length > 0) throw new AppError('Wilayah tidak ditemukan', 400, { regionIds: missing });
}

/** Without a mail server, the administrator gets the link to hand over. */
const delivery = (sent: boolean, link: string): LinkDelivery => (sent ? { sent } : { sent, link });

export async function inviteUser(invite: NewInvite, actorId: string): Promise<LinkDelivery> {
  const regionIds = invite.role === 'admin' ? [] : [...new Set(invite.regionIds)];
  const link = await inTransaction(async (client) => {
    await assertRegionsExist(client, regionIds);
    return createInviteLink(client, { ...invite, regionIds }, actorId);
  });
  return delivery(await sendInvite(invite, link), link);
}

/** Makes a new link for an open invitation; the earlier one stops working. */
export async function renewInvite(inviteId: string, actorId: string): Promise<LinkDelivery & { email: string }> {
  const { rows } = await getPgPool().query<{ email: string; name: string; role: AccountRole; regionIds: string[] }>(
    `SELECT email, name, role, region_ids::text[] AS "regionIds" FROM user_invites
      WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`,
    [inviteId],
  );
  if (!rows[0]) throw new AppError('Undangan tidak ditemukan atau sudah dipakai', 404);
  return { ...(await inviteUser(rows[0], actorId)), email: rows[0].email };
}

export async function revokeInvite(inviteId: string): Promise<{ email: string }> {
  const { rows } = await getPgPool().query<{ email: string }>(
    `UPDATE user_invites SET revoked_at = NOW()
      WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING email`,
    [inviteId],
  );
  if (!rows[0]) throw new AppError('Undangan tidak ditemukan atau sudah dipakai', 404);
  return rows[0];
}

/** What someone started as an administrator ends with that role. */
async function revokeInvitesBy(client: Queryable, userId: string): Promise<void> {
  await client.query(
    'UPDATE user_invites SET revoked_at = NOW() WHERE created_by = $1 AND accepted_at IS NULL AND revoked_at IS NULL',
    [userId],
  );
}

export interface UserChanges {
  email?: string;
  name?: string;
  role?: AccountRole;
  disabled?: boolean;
}

/**
 * Sets role and status. Returns false, and changes nothing, when that would leave
 * no administrator; the row locks keep two of them from removing each other.
 */
export async function changeAccess(
  client: Queryable,
  before: ManagedUser,
  { role, disabled }: { role: AccountRole; disabled: boolean },
): Promise<boolean> {
  const admins = await client.query<{ id: string }>(
    "SELECT id::text AS id FROM users WHERE role = 'admin' AND disabled_at IS NULL ORDER BY id FOR UPDATE",
  );
  const staysAdmin = role === 'admin' && !disabled;
  if (!staysAdmin && admins.rows.length === 1 && admins.rows[0].id === before.id) return false;
  await client.query(
    `UPDATE users SET role = $2, updated_at = NOW(), disabled_at = CASE WHEN $3 THEN COALESCE(disabled_at, NOW()) END
      WHERE id = $1`,
    [before.id, role, disabled],
  );
  if (before.role === 'admin' && !staysAdmin) await revokeInvitesBy(client, before.id);
  if (disabled && !before.disabled) {
    await endAllSessions(client, before.id);
    await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [before.id]);
  }
  if (disabled !== before.disabled || role !== before.role) await withdrawLostAccess(client, before.id);
  return true;
}

async function changeEmail(client: Queryable, user: ManagedUser, email: string): Promise<void> {
  const taken = await client.query('SELECT 1 FROM users WHERE email = $1', [email]);
  if (taken.rowCount) throw new AppError('Email ini sudah memiliki akun', 409, { code: 'EMAIL_TAKEN' });
  await client.query('UPDATE users SET email = $2, updated_at = NOW() WHERE id = $1', [user.id, email]);
  // Links on their way to the former mailbox must not open the account.
  await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [user.id]);
}

/** An administrator changes an account, but cannot lower or disable their own. */
export async function updateUser(
  userId: string,
  changes: UserChanges,
  actorId: string,
): Promise<{ before: ManagedUser; after: ManagedUser }> {
  const result = await inTransaction(async (client) => {
    const before = await getUser(userId, client);
    const role = changes.role ?? before.role;
    const disabled = changes.disabled ?? before.disabled;
    if (before.id === actorId && before.role === 'admin' && (role !== 'admin' || disabled)) {
      throw new AppError('Anda tidak dapat menurunkan peran atau menonaktifkan akun sendiri. Minta admin lain', 409, { code: 'OWN_ACCOUNT' });
    }
    if (!(await changeAccess(client, before, { role, disabled }))) {
      throw new AppError('Harus ada minimal satu admin aktif', 409, { code: 'LAST_ADMIN' });
    }
    if (changes.email && normaliseEmail(changes.email) !== before.email) {
      if (before.id === actorId) throw new AppError('Alamat email akun sendiri hanya dapat diubah admin lain', 409, { code: 'OWN_ACCOUNT' });
      await changeEmail(client, before, normaliseEmail(changes.email));
    }
    if (changes.name) await client.query('UPDATE users SET name = $2 WHERE id = $1', [before.id, changes.name.trim()]);
    return { before, after: await getUser(before.id, client) };
  });
  const { before, after } = result;
  if (before.email !== after.email) {
    const paragraphs = [`Halo ${after.name},`, `Admin mengubah alamat email akun Petakeu Anda dari ${before.email} menjadi ${after.email}.`];
    for (const to of [before.email, after.email]) void sendMail({ to, subject: 'Alamat email akun Anda diubah', paragraphs });
  }
  return result;
}

/** Replaces the regions an account may work on. An empty list means all regions. */
export async function replaceRegions(client: Queryable, userId: string, regionIds: readonly string[], actorId: string): Promise<void> {
  await client.query('DELETE FROM user_region_scopes WHERE user_sub = $1', [userId]);
  await client.query(
    'INSERT INTO user_region_scopes (user_sub, region_id, created_by) SELECT $1, region_id, $3 FROM unnest($2::uuid[]) AS region_id',
    [userId, regionIds, actorId],
  );
  await withdrawLostAccess(client, userId);
}

export async function setUserRegions(
  userId: string,
  regionIds: readonly string[],
  actorId: string,
): Promise<{ before: ManagedUser; after: ManagedUser }> {
  const wanted = [...new Set(regionIds)];
  const result = await inTransaction(async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const before = await getUser(userId, client);
    await assertRegionsExist(client, wanted);
    await replaceRegions(client, before.id, wanted, actorId);
    return { before, after: await getUser(before.id, client) };
  });
  return result;
}

/** Makes a reset link for someone who asked an administrator. */
export async function resetUserPassword(userId: string, actorId: string): Promise<LinkDelivery & { email: string }> {
  const user = await getUser(userId);
  if (user.disabled) throw new AppError('Aktifkan akun ini terlebih dahulu', 409);
  const provider = await onlyThroughProvider(user.id);
  if (provider) throw new AppError(`Akun ini masuk lewat ${provider}, jadi kata sandi di Petakeu tidak berlaku untuknya`, 409, { code: 'SSO_ONLY' });
  const link = await inTransaction((client) => createResetLink(client, user.id, actorId));
  return { ...delivery(await sendResetLink(user, link), link), email: normaliseEmail(user.email) };
}

export async function endUserSessions(userId: string): Promise<{ ended: number }> {
  const user = await getUser(userId);
  return { ended: await inTransaction((client) => endAllSessions(client, user.id)) };
}
