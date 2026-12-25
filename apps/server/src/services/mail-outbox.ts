import { loadEnv } from '../config/env';
import { getPgPool } from '../db/postgres';
import { logger } from '../utils/logger';
import { outgoingMailsTotal } from '../utils/metrics';

import { HandedOverError, deliverMail, isMailConfigured } from './mailer';
import { readReportFile } from './report-file-service';

import type { Queryable } from '../types/database';

/**
 * E-mails wait in `outgoing_mails` until a mail server takes them. A row is
 * claimed before it is sent. When the server refuses or cannot be reached it is
 * tried again; when the connection breaks after the message was handed over,
 * nobody knows, and it is not sent again by itself.
 */

export interface OutgoingMail {
  kind: string;
  recipient: string;
  subject: string;
  paragraphs: readonly string[];
  /** Path within the app. */
  link?: { label: string; path: string };
  reportId?: string;
  /** Whose account it is about. Withdrawn while it waits, when that account loses its rights. */
  userId?: string;
  /** A second message with the same key is dropped. */
  dedupeKey?: string;
}

interface ClaimedMail {
  id: string;
  recipient: string;
  subject: string;
  paragraphs: string[];
  link_label: string | null;
  link: string | null;
  report_id: string | null;
  attempts: number;
}

const MAX_ATTEMPTS = 6;
/** Larger files stay in the app; many servers refuse more. */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const POLL_MS = 5_000;

/** Without a mail server nothing is written, so that setting one up later does not release old messages. */
export async function queueMails(db: Queryable, mails: readonly OutgoingMail[]): Promise<number> {
  if (mails.length === 0 || !isMailConfigured()) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO outgoing_mails(kind, recipient, subject, paragraphs, link_label, link, report_id, user_id, dedupe_key)
     SELECT m.kind, m.recipient, m.subject, ARRAY(SELECT jsonb_array_elements_text(m.paragraphs)), m.link_label, m.link, m.report_id, m.user_id, m.dedupe_key
       FROM jsonb_to_recordset($1::jsonb) AS m(kind text, recipient text, subject text, paragraphs jsonb, link_label text, link text, report_id uuid, user_id uuid, dedupe_key text)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [JSON.stringify(mails.map((mail) => ({
      kind: mail.kind, recipient: mail.recipient, subject: mail.subject, paragraphs: mail.paragraphs, link_label: mail.link?.label ?? null, link: mail.link?.path ?? null,
      report_id: mail.reportId ?? null, user_id: mail.userId ?? null, dedupe_key: mail.dedupeKey ?? null,
    })))],
  );
  return rowCount ?? 0;
}

async function claim(limit: number): Promise<ClaimedMail[]> {
  const { rows } = await getPgPool().query<ClaimedMail>(
    `UPDATE outgoing_mails SET status = 'sending', claimed_at = NOW(), attempts = attempts + 1
      WHERE id IN (SELECT id FROM outgoing_mails WHERE status = 'waiting' AND next_attempt_at <= NOW() ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING id::text, recipient, subject, paragraphs, link_label, link, report_id::text, attempts`,
    [limit],
  );
  return rows;
}

async function attachmentOf(mail: ClaimedMail): Promise<{ attachments?: Array<{ filename: string; content: Buffer }>; note?: string }> {
  if (!mail.report_id) return {};
  const file = await readReportFile(mail.report_id, MAX_ATTACHMENT_BYTES);
  if (file === 'missing') return { note: 'Berkas laporan sudah tidak tersedia. Buat ulang laporannya di Petakeu.' };
  if (file === 'too_large') return { note: 'Berkas laporan terlalu besar untuk dilampirkan. Buka Petakeu untuk mengunduhnya.' };
  return { attachments: [file] };
}

/**
 * What an error says about the message. Only a permanent answer about the
 * recipient or the message itself is final; a wrong password or a server that
 * is not well concerns every mail, and passes.
 */
export function classifyMailError(error: unknown): 'refused' | 'later' | 'unknown' {
  if (error instanceof HandedOverError) return 'unknown';
  const { code, command, responseCode } = error as { code?: string; command?: string; responseCode?: number };
  const aboutThisMail = code === 'EMESSAGE' || (code === 'EENVELOPE' && command === 'RCPT TO');
  return aboutThisMail && responseCode !== undefined && responseCode >= 500 ? 'refused' : 'later';
}

export interface UndeliveredMail {
  reportId: string | null;
  recipient: string;
  /** `unreachable`: the mail server did not answer, or not as it should, on any attempt. */
  why: 'refused' | 'unreachable' | 'unknown';
}
/** Told about each mail that did not reach its recipient. */
export type UndeliveredHandler = (db: Queryable, mail: UndeliveredMail) => Promise<void>;

async function send(mail: ClaimedMail, onUndelivered: UndeliveredHandler): Promise<void> {
  const settle = (status: string, error: string | null = null, delayMinutes = 0) =>
    getPgPool().query(
      `UPDATE outgoing_mails SET status = $2, last_error = $3, sent_at = CASE WHEN $2 = 'sent' THEN NOW() END, next_attempt_at = NOW() + make_interval(mins => $4) WHERE id = $1`,
      [mail.id, status, error, delayMinutes],
    );
  try {
    const { attachments, note } = await attachmentOf(mail);
    await deliverMail({
      to: mail.recipient,
      subject: mail.subject,
      paragraphs: note ? [...mail.paragraphs, note] : mail.paragraphs,
      link: mail.link && mail.link_label ? { label: mail.link_label, url: `${loadEnv().appPublicUrl}${mail.link}` } : undefined,
      attachments,
    });
  } catch (error) {
    const { responseCode, code } = error as { responseCode?: number; code?: string };
    const verdict = classifyMailError(error);
    const over = verdict !== 'later' || mail.attempts >= MAX_ATTEMPTS;
    const status = verdict === 'unknown' ? 'unknown' : over ? 'failed' : 'waiting';
    logger.warn({ mailId: mail.id, code, responseCode, attempts: mail.attempts, status }, '[mail] Message not delivered');
    if (status !== 'waiting') outgoingMailsTotal.inc({ status });
    // 2, 8, 32 minutes, then every two hours.
    await settle(status, [code, responseCode].filter(Boolean).join(' ') || 'error', Math.min(120, 2 * 4 ** (mail.attempts - 1)));
    if (over) await onUndelivered(getPgPool(), { reportId: mail.report_id, recipient: mail.recipient, why: verdict === 'later' ? 'unreachable' : verdict });
    return;
  }
  outgoingMailsTotal.inc({ status: 'sent' });
  // The mail is gone. If this cannot be written down, the row stays `sending` and ends as `unknown`: never sent twice.
  await settle('sent');
}

/** Sends what is due. Safe to run in several processes at once. */
export async function sendDueMails(onUndelivered: UndeliveredHandler, stopped: () => boolean = () => false): Promise<number> {
  if (!isMailConfigured()) return 0;
  // Claimed long ago by a process that is gone: the server may have taken it or not.
  const interrupted = await getPgPool().query<ClaimedMail>(
    "UPDATE outgoing_mails SET status = 'unknown', last_error = 'interrupted' WHERE status = 'sending' AND claimed_at < NOW() - INTERVAL '10 minutes' RETURNING report_id::text, recipient",
  );
  for (const mail of interrupted.rows) await onUndelivered(getPgPool(), { reportId: mail.report_id, recipient: mail.recipient, why: 'unknown' });
  let sent = 0;
  while (!stopped()) {
    const mails = await claim(5);
    if (mails.length === 0) break;
    const results = await Promise.allSettled(mails.map((mail) => send(mail, onUndelivered)));
    for (const result of results) if (result.status === 'rejected') logger.error({ err: result.reason as unknown }, '[mail] Outcome could not be recorded');
    sent += mails.length;
  }
  return sent;
}

/** Looks for due messages every few seconds. `close` waits for the ones on their way. */
export function startMailSender(onUndelivered: UndeliveredHandler): { close(): Promise<void> } {
  let current: Promise<unknown> | null = null;
  let closing = false;
  const timer = setInterval(() => {
    current ??= sendDueMails(onUndelivered, () => closing)
      .catch((err: unknown) => logger.error({ err }, '[mail] Outbox could not be processed'))
      .finally(() => { current = null; });
  }, POLL_MS);
  return {
    close: async () => {
      closing = true;
      clearInterval(timer);
      await current;
    },
  };
}
