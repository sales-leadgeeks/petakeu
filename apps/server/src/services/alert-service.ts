import * as nodemailer from 'nodemailer';

import { loadAlertConfig } from '../config/env';
import { getPgPool } from '../db/postgres';
import { logger } from '../utils/logger';
import { alertsSent } from '../utils/metrics';

import { defisitwatchService } from './defisitwatch-service';

/**
 * IRF alerts. The single source of truth for the IRF score and its red/orange
 * bands is `defisitwatch-service.getWatchlist` (red >= 50, orange >= 25).
 *
 * Insertion is idempotent per (region, period, category) via the unique key on
 * `fiscal_alert_events`; delivery is decoupled from insertion through the
 * `channels` column, so a failed or unconfigured send stays pending and is
 * retried on the next run, never lost and never sent twice.
 */

export type AlertCategory = 'red' | 'orange';
export type AlertSkipReason = 'disabled' | 'coverage';

export interface AlertEvaluationResult {
  /** Candidate (red/orange, reporting) regions considered this run. */
  evaluated: number;
  /** New `fiscal_alert_events` rows inserted this run. */
  created: number;
  /** Rows for this period still waiting for email delivery after the run. */
  pending: number;
  /** Whether a digest email was delivered this run. */
  sent: boolean;
  skipped?: AlertSkipReason;
  reported?: number;
  expected?: number;
}

interface PendingAlertRow {
  id: string;
  regionId: string;
  regionName: string;
  category: AlertCategory;
  irf: number;
  reasons: string[];
}

const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const CATEGORY_LABELS: Record<AlertCategory, string> = { red: 'Merah', orange: 'Oranye' };

function hasValue(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/** Email is sent only when the SMTP host, credentials AND a recipient are all set (no default recipient). */
export function isEmailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return hasValue(env.SMTP_HOST) && hasValue(env.SMTP_USER) && hasValue(env.SMTP_PASS) && hasValue(env.EMAIL_TO);
}

function isWhatsAppEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WHATSAPP_ENABLED === 'true' && hasValue(env.WHATSAPP_API_KEY);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return entities[character];
  });
}

function parseReasons(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toPendingRow(row: Record<string, unknown>): PendingAlertRow {
  return {
    id: String(row.id),
    regionId: String(row.region_id),
    regionName: String(row.region_name ?? row.region_id),
    category: row.category === 'red' ? 'red' : 'orange',
    irf: Number(row.irf),
    reasons: parseReasons(row.reasons),
  };
}

async function loadPending(period: string, channel: 'email' | 'whatsapp'): Promise<PendingAlertRow[]> {
  const { rows } = await getPgPool().query(
    `SELECT e.id::text AS id, e.region_id::text AS region_id, r.name AS region_name,
            e.category, e.irf, e.reasons
       FROM fiscal_alert_events e
       JOIN regions r ON r.id = e.region_id
      WHERE e.period = ($1 || '-01')::date
        AND NOT ($2 = ANY(e.channels))
      ORDER BY (e.category = 'red') DESC, e.irf DESC, r.name`,
    [period, channel],
  );
  return rows.map((row: Record<string, unknown>) => toPendingRow(row));
}

async function markDelivered(ids: string[], channel: 'email' | 'whatsapp'): Promise<void> {
  if (ids.length === 0) return;
  // The NOT ANY guard keeps `channels` free of duplicates if two runs overlap.
  await getPgPool().query(
    `UPDATE fiscal_alert_events
        SET channels = array_append(channels, $2)
      WHERE id = ANY($1::uuid[])
        AND NOT ($2 = ANY(channels))`,
    [ids, channel],
  );
}

export function buildDigestEmail(
  period: string,
  rows: PendingAlertRow[],
  linkTemplate: string,
): { subject: string; html: string } {
  const nRed = rows.filter((row) => row.category === 'red').length;
  const nOrange = rows.filter((row) => row.category === 'orange').length;
  const subject = `Petakeu - Ringkasan Risiko Fiskal ${period}: ${nRed} Merah, ${nOrange} Oranye`;
  const bodyRows = rows
    .map((row) => {
      const link = linkTemplate.replace(/\{regionId\}/g, encodeURIComponent(row.regionId));
      return `<tr>
          <td><a href="${escapeHtml(link)}">${escapeHtml(row.regionName)}</a></td>
          <td style="text-align:right">${escapeHtml(row.irf.toFixed(0))}</td>
          <td>${CATEGORY_LABELS[row.category]}</td>
          <td>${escapeHtml(row.reasons.join(', ') || '—')}</td>
        </tr>`;
    })
    .join('\n');
  const html = `
    <h2>Ringkasan Risiko Fiskal DefisitWatch — ${escapeHtml(period)}</h2>
    <p>${nRed} daerah berstatus Merah dan ${nOrange} daerah berstatus Oranye pada periode ini.</p>
    <table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse">
      <thead><tr><th>Daerah</th><th>IRF</th><th>Kategori</th><th>Alasan</th></tr></thead>
      <tbody>
        ${bodyRows}
      </tbody>
    </table>
  `;
  return { subject, html };
}

function createTransporter(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.SMTP_PORT || 587);
  const secure = env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : port === 465;
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure,
    connectionTimeout: 30_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  });
}

/** Sends ONE digest for every still-pending row; marks rows only after `sendMail` resolves. */
async function deliverEmailDigest(period: string, pending: PendingAlertRow[]): Promise<boolean> {
  const transporter = createTransporter();
  try {
    const { subject, html } = buildDigestEmail(
      period,
      pending,
      process.env.EMAIL_TEMPLATE || 'https://defisitwatch.jatim.go.id/detail/{regionId}',
    );
    await transporter.sendMail({
      from: process.env.EMAIL_FROM || 'noreply@petakeu.jatim.go.id',
      to: process.env.EMAIL_TO,
      subject,
      html,
    });
  } catch (err) {
    // Rows stay pending; the next run retries them in one digest.
    logger.error({ err, period, pending: pending.length }, '[alerts] Digest email failed; alerts stay pending');
    return false;
  } finally {
    transporter.close();
  }

  const nRed = pending.filter((row) => row.category === 'red').length;
  const nOrange = pending.length - nRed;
  if (nRed > 0) alertsSent.inc({ channel: 'email', level: 'merah' }, nRed);
  if (nOrange > 0) alertsSent.inc({ channel: 'email', level: 'oranye' }, nOrange);
  try {
    await markDelivered(
      pending.map((row) => row.id),
      'email',
    );
  } catch (err) {
    // The mail went out; if marking fails the rows would be re-sent next run, so say so loudly.
    logger.error({ err, period, ids: pending.map((row) => row.id) }, '[alerts] Digest sent but rows could not be marked as emailed');
  }
  return true;
}

/** WhatsApp is still a logging placeholder; same pending/mark pattern, once per run. */
async function deliverWhatsAppPlaceholder(period: string): Promise<void> {
  try {
    const pending = await loadPending(period, 'whatsapp');
    if (pending.length === 0) return;
    logger.info(
      { period, regions: pending.length, phoneNumberConfigured: hasValue(process.env.WHATSAPP_PHONE_NUMBER) },
      '[alerts] WhatsApp digest would be sent (placeholder)',
    );
    await markDelivered(
      pending.map((row) => row.id),
      'whatsapp',
    );
    alertsSent.inc({ channel: 'whatsapp', level: 'digest' });
  } catch (err) {
    logger.error({ err, period }, '[alerts] WhatsApp placeholder failed; alerts stay pending');
  }
}

export async function evaluateIrfAndSendAlerts(period: string): Promise<AlertEvaluationResult> {
  const config = loadAlertConfig();
  if (!config.enabled) {
    return { evaluated: 0, created: 0, pending: 0, sent: false, skipped: 'disabled' };
  }
  if (!PERIOD_PATTERN.test(period)) {
    throw new Error(`Invalid alert period: ${period}`);
  }

  // 1. Coverage guard over regencies only: missing data is NULL, not zero.
  const watchlist = await defisitwatchService.getWatchlist(period);
  const expected = watchlist.length;
  const reported = watchlist.filter((item) => item.category !== 'unreported').length;
  if (expected === 0 || reported / expected < config.minCoverage) {
    logger.warn(
      { period, reported, expected, minCoverage: config.minCoverage },
      '[alerts] Reporting coverage below threshold; alert evaluation skipped',
    );
    return { evaluated: 0, created: 0, pending: 0, sent: false, skipped: 'coverage', reported, expected };
  }

  // 2. One IRF definition: DefisitWatch's watchlist, limited to regions that reported.
  const candidates = watchlist.filter(
    (item): item is typeof item & { category: AlertCategory; irf: number } => item.category === 'red' || item.category === 'orange',
  );

  // 3. Idempotent insert: the unique (region, period, category) key drops repeats.
  let created = 0;
  if (candidates.length > 0) {
    const inserted = await getPgPool().query(
      `INSERT INTO fiscal_alert_events(region_id, period, category, irf, reasons)
       SELECT c.region_id::uuid, ($1 || '-01')::date, c.category, c.irf, c.reasons
         FROM unnest($2::text[], $3::text[], $4::numeric[], $5::jsonb[]) AS c(region_id, category, irf, reasons)
       ON CONFLICT (region_id, period, category) DO NOTHING
       RETURNING id::text AS id`,
      [
        period,
        candidates.map((item) => item.regionId),
        candidates.map((item) => item.category),
        candidates.map((item) => item.irf),
        candidates.map((item) => JSON.stringify([item.topReason])),
      ],
    );
    created = inserted.rows.length;
  }

  // 4. Deliver everything still pending for this period (new rows + earlier failed sends).
  const pending = await loadPending(period, 'email');
  let sent = false;
  if (pending.length > 0) {
    if (isEmailConfigured()) {
      sent = await deliverEmailDigest(period, pending);
    } else {
      logger.info(
        { period, pending: pending.length },
        '[alerts] Email not configured (SMTP_HOST/SMTP_USER/SMTP_PASS/EMAIL_TO); alerts stay pending',
      );
    }
  }
  if (isWhatsAppEnabled()) {
    await deliverWhatsAppPlaceholder(period);
  }

  return {
    evaluated: candidates.length,
    created,
    pending: sent ? 0 : pending.length,
    sent,
    reported,
    expected,
  };
}

export const alertService = { evaluateIrfAndSendAlerts, isEmailConfigured };
