import { getPgPool } from '../db/postgres';
import { notify } from '../services/notification-service';
import {
  endUserSessions,
  getUser,
  inviteUser,
  listOpenInvites,
  listUsers,
  renewInvite,
  resetUserPassword,
  revokeInvite,
  setUserRegions,
  updateUser,
} from '../services/user-service';
import { resetTwoFactor } from '../services/two-factor-service';
import { AppError } from '../utils/app-error';
import { asyncHandler } from '../utils/async-handler';
import { auditRequest } from '../utils/audit-request';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import { uuidParam } from '../utils/revenue-request';
import { inviteUserSchema, updateUserSchema, userRegionsSchema } from '../validators/user';

import type { Request, Response } from 'express';
import type { LinkDelivery, ManagedUser } from '../types/user';

const userId = (req: Request) => uuidParam(requestParam(req, 'id'), 'ID pengguna tidak valid');
/** Own access goes through the profile page, which asks for the password or a code: an open screen is not enough. */
function otherUserId(req: Request): string {
  const id = userId(req);
  if (id === req.user?.sub) throw new AppError('Gunakan halaman Profil & keamanan untuk akun Anda sendiri', 409, { code: 'OWN_ACCOUNT' });
  return id;
}
const inviteId = (req: Request) => uuidParam(requestParam(req, 'id'), 'ID undangan tidak valid');

function audit(req: Request, action: string, resourceId: string | undefined, details?: Record<string, unknown>): Promise<void> {
  return auditRequest(req, { event: `user.${action}`, action, resource: 'users', resource_id: resourceId, details });
}

/** The link itself is a secret, so it is left out of the audit trail. */
function respondWithLink(res: Response, { sent, link }: LinkDelivery): void {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { sent, link } });
}

const list = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await listUsers() });
});

const invites = asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await listOpenInvites() });
});

const invite = asyncHandler(async (req: Request, res: Response) => {
  const input = parseBody(inviteUserSchema, req.body);
  const result = await inviteUser(input, req.user!.sub);
  await audit(req, 'invite', undefined, { ...input, sent: result.sent });
  respondWithLink(res, result);
});

const resendInvite = asyncHandler(async (req: Request, res: Response) => {
  const { email, ...result } = await renewInvite(inviteId(req), req.user!.sub);
  await audit(req, 'invite_renew', undefined, { email, sent: result.sent });
  respondWithLink(res, result);
});

const cancelInvite = asyncHandler(async (req: Request, res: Response) => {
  await audit(req, 'invite_cancel', undefined, await revokeInvite(inviteId(req)));
  res.status(204).end();
});

/** An administrator who can act for another one could approve their own work. Nobody can prevent that, but all of them hear of it. */
async function tellAdministrators(req: Request, account: Pick<ManagedUser, 'name' | 'email'>, change: string): Promise<void> {
  const actor = await getUser(req.user!.sub);
  await notify(getPgPool(), { roles: ['admin'], except: req.user!.sub }, {
    kind: 'admin_account', title: `Akun admin ${account.name} diubah`,
    body: `${change} Dilakukan oleh ${actor.name}. Bila tidak ada yang mengetahuinya, periksa jejak audit dan akhiri sesi akun tersebut.`,
    link: '/admin/audit', linkLabel: 'Buka jejak audit',
  });
}

const summary = ({ email, name, role, disabled }: ManagedUser) => ({ email, name, role, disabled });

const update = asyncHandler(async (req: Request, res: Response) => {
  const { before, after } = await updateUser(userId(req), parseBody(updateUserSchema, req.body), req.user!.sub);
  await audit(req, 'update', after.id, { before: summary(before), after: summary(after) });
  if (before.role !== 'admin' && after.role === 'admin') await tellAdministrators(req, after, `${after.name} (${after.email}) menjadi admin.`);
  else if (before.role === 'admin' && before.email !== after.email) await tellAdministrators(req, after, `Alamat emailnya diubah dari ${before.email} menjadi ${after.email}.`);
  res.json({ data: after });
});

const regionNames = (user: ManagedUser) => user.regions.map((region) => region.name);

const setRegions = asyncHandler(async (req: Request, res: Response) => {
  const { before, after } = await setUserRegions(userId(req), parseBody(userRegionsSchema, req.body).regionIds, req.user!.sub);
  await audit(req, 'set_regions', after.id, { before: regionNames(before), after: regionNames(after) });
  res.json({ data: after });
});

const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const id = otherUserId(req);
  const result = await resetUserPassword(id, req.user!.sub);
  await audit(req, 'password_reset_link', id, { sent: result.sent });
  const user = await getUser(id);
  if (user.role === 'admin') await tellAdministrators(req, user, 'Tautan untuk mengatur ulang kata sandinya dibuat.');
  respondWithLink(res, result);
});

const endSessions = asyncHandler(async (req: Request, res: Response) => {
  const id = userId(req);
  const result = await endUserSessions(id);
  await audit(req, 'end_sessions', id, result);
  res.json({ data: result });
});

const clearTwoFactor = asyncHandler(async (req: Request, res: Response) => {
  const id = otherUserId(req);
  await resetTwoFactor(id);
  await audit(req, 'reset_two_factor', id);
  const user = await getUser(id);
  if (user.role === 'admin') await tellAdministrators(req, user, 'Autentikasi dua langkahnya dihapus.');
  res.status(204).end();
});

export const userController = { list, invites, invite, resendInvite, cancelInvite, update, setRegions, resetPassword, resetTwoFactor: clearTwoFactor, endSessions };
