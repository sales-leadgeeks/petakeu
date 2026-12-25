import { z } from 'zod';

import { countUnreadAlerts } from '../services/alert-inbox-service';
import { isNotificationKind } from '../services/notification-kinds';
import { countUnread, listNotifications, listPreferences, markRead, savePreference } from '../services/notification-service';
import { resolveRequestScope } from '../services/scope-service';
import { AppError } from '../utils/app-error';
import { asyncHandler } from '../utils/async-handler';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';

import type { AccountRole } from '../types/auth';

export const readSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200).optional() }).strict();
const preferenceSchema = z.object({ inApp: z.boolean(), email: z.boolean() }).strict();

const list = asyncHandler(async (req, res) => {
  const before = z.string().uuid().optional().safeParse(req.query.before);
  if (!before.success) throw new AppError('Penanda halaman tidak valid', 400);
  const { items, hasMore } = await listNotifications(req.user!.sub, before.data);
  res.json({ data: items, meta: { hasMore } });
});

/** What the bell shows; asked every minute by every open page, so it only counts. */
const summary = asyncHandler(async (req, res) => {
  const [messages, alerts] = await Promise.all([countUnread(req.user!.sub), countUnreadAlerts(req.user!.sub, await resolveRequestScope(req))]);
  res.json({ data: { messages, alerts } });
});

const read = asyncHandler(async (req, res) => {
  await markRead(req.user!.sub, parseBody(readSchema, req.body).ids);
  res.status(204).send();
});

const preferences = asyncHandler(async (req, res) => {
  res.json({ data: await listPreferences(req.user!.sub, req.user!.role as AccountRole) });
});

const updatePreference = asyncHandler(async (req, res) => {
  const kind = requestParam(req, 'kind');
  const choice = parseBody(preferenceSchema, req.body);
  if (!isNotificationKind(kind)) throw new AppError('Jenis pemberitahuan tidak dikenal', 404);
  await savePreference(req.user!.sub, kind, choice);
  res.json({ data: await listPreferences(req.user!.sub, req.user!.role as AccountRole) });
});

export const notificationController = { list, summary, read, preferences, updatePreference };
