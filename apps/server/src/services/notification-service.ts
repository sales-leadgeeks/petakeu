import { getPgPool } from '../db/postgres';

import { queueMails } from './mail-outbox';
import { NOTIFICATION_KINDS, definitionOf, type NotificationChannel, type NotificationKind } from './notification-kinds';

import type { AccountRole } from '../types/auth';
import type { Queryable } from '../types/database';
import type { AppNotification, NotificationPreference } from '../types/notification';

/** The one way to tell people something, in the app and by e-mail. */

export interface Message {
  kind: NotificationKind;
  title: string;
  body?: string;
  /** Path within the app. */
  link?: string;
  linkLabel?: string;
  /** Someone gets a second message with the same key only once. */
  dedupeKey?: string;
}

export interface Recipient {
  id: string;
  email: string;
  name: string;
  role: AccountRole;
}

/** Active accounts that want this kind of message on this channel. */
export async function recipientsOf(db: Queryable, kind: NotificationKind, channel: NotificationChannel, only?: { ids?: readonly string[]; roles?: readonly AccountRole[] }): Promise<Recipient[]> {
  const { roles, defaults } = definitionOf(kind);
  const byDefault = defaults[channel];
  if (byDefault === undefined) return [];
  const column = channel === 'inApp' ? 'in_app' : 'email';
  const { rows } = await db.query<Recipient>(
    `SELECT u.id::text, u.email, u.name, u.role
       FROM users u LEFT JOIN notification_preferences p ON p.user_id = u.id AND p.kind = $1
      WHERE u.disabled_at IS NULL AND u.role = ANY($2::text[]) AND COALESCE(p.${column}, $3)
        AND ($4::text[] IS NULL OR u.id::text = ANY($4))
      ORDER BY u.id`,
    [kind, roles.filter((role) => !only?.roles || only.roles.includes(role)), byDefault, only?.ids ?? null],
  );
  return rows;
}

/**
 * Tells these people, each on the channels they chose. With the connection of a
 * transaction the messages exist exactly when what they are about does.
 */
export async function notify(db: Queryable, to: { ids?: readonly string[]; roles?: readonly AccountRole[]; except?: string }, message: Message): Promise<void> {
  const wanted = async (channel: NotificationChannel) => (await recipientsOf(db, message.kind, channel, to)).filter((person) => person.id !== to.except);
  const inApp = await wanted('inApp');
  if (inApp.length > 0) {
    await db.query(
      `INSERT INTO notifications(user_id, kind, title, body, link, dedupe_key)
       SELECT id, $2, $3, $4, $5, $6 FROM unnest($1::uuid[]) AS id ON CONFLICT DO NOTHING`,
      [inApp.map((person) => person.id), message.kind, message.title.slice(0, 200), message.body ?? '', message.link ?? null, message.dedupeKey ?? null],
    );
  }
  await queueMails(db, (await wanted('email')).map((person) => ({
    kind: message.kind,
    recipient: person.email,
    userId: person.id,
    subject: message.title,
    paragraphs: [`Yth. ${person.name},`, message.body || message.title],
    link: message.link ? { label: message.linkLabel ?? 'Buka di Petakeu', path: message.link } : undefined,
    dedupeKey: message.dedupeKey ? `${message.dedupeKey}:${person.id}` : undefined,
  })));
}

const PAGE = 30;

export async function listNotifications(userId: string, before?: string): Promise<{ items: AppNotification[]; hasMore: boolean }> {
  const { rows } = await getPgPool().query<AppNotification>(
    `SELECT id::text, kind, title, body, link, created_at AS "createdAt", read_at AS "readAt" FROM notifications
      WHERE user_id::text = $1
        AND ($2::text IS NULL OR (created_at, id) < (SELECT n.created_at, n.id FROM notifications n WHERE n.id::text = $2 AND n.user_id::text = $1))
      ORDER BY created_at DESC, id DESC LIMIT ${PAGE + 1}`,
    [userId, before ?? null],
  );
  return { items: rows.slice(0, PAGE), hasMore: rows.length > PAGE };
}

export async function countUnread(userId: string): Promise<number> {
  const { rows } = await getPgPool().query<{ unread: number }>('SELECT COUNT(*)::int AS unread FROM notifications WHERE user_id::text = $1 AND read_at IS NULL', [userId]);
  return rows[0].unread;
}

/** Without ids: everything up to now. */
export async function markRead(userId: string, ids?: readonly string[]): Promise<void> {
  await getPgPool().query('UPDATE notifications SET read_at = NOW() WHERE user_id::text = $1 AND read_at IS NULL AND ($2::text[] IS NULL OR id::text = ANY($2))', [userId, ids ?? null]);
}

export async function listPreferences(userId: string, role: AccountRole): Promise<NotificationPreference[]> {
  const { rows } = await getPgPool().query<{ kind: string; in_app: boolean; email: boolean }>('SELECT kind, in_app, email FROM notification_preferences WHERE user_id::text = $1', [userId]);
  const chosen = new Map(rows.map((row) => [row.kind, row]));
  return (Object.keys(NOTIFICATION_KINDS) as NotificationKind[])
    .map((kind) => ({ kind, definition: definitionOf(kind) }))
    .filter(({ definition }) => definition.roles.includes(role))
    .map(({ kind, definition: { label, description, defaults } }) => ({
      kind, label, description,
      inApp: defaults.inApp === undefined ? null : chosen.get(kind)?.in_app ?? defaults.inApp,
      email: defaults.email === undefined ? null : chosen.get(kind)?.email ?? defaults.email,
    }));
}

export async function savePreference(userId: string, kind: NotificationKind, choice: { inApp: boolean; email: boolean }): Promise<void> {
  await getPgPool().query(
    `INSERT INTO notification_preferences(user_id, kind, in_app, email) SELECT id, $2, $3, $4 FROM users WHERE id::text = $1
     ON CONFLICT (user_id, kind) DO UPDATE SET in_app = EXCLUDED.in_app, email = EXCLUDED.email, updated_at = NOW()`,
    [userId, kind, choice.inApp, choice.email],
  );
}

/** Read messages go after half a year, sent mails after three months. */
export async function purgeOldMessages(): Promise<void> {
  await getPgPool().query("DELETE FROM notifications WHERE COALESCE(read_at, created_at + INTERVAL '180 days') < NOW() - INTERVAL '180 days'");
  await getPgPool().query("DELETE FROM outgoing_mails WHERE status <> 'waiting' AND created_at < NOW() - INTERVAL '90 days'");
}

/** Tells administrators that something waits for them on the page with failed work. Once a day, however much fails. */
export const reportSystemFailure = (db: Queryable): Promise<void> =>
  notify(db, { roles: ['admin'] }, {
    kind: 'failure', title: 'Ada pekerjaan yang gagal karena gangguan sistem', body: 'Periksa penyebabnya, lalu coba lagi dari daftar.',
    link: '/admin/failed-work', linkLabel: 'Buka daftar', dedupeKey: `failure:${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })}`,
  });
