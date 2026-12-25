import { loadAlertConfig } from '../config/env';
import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { periodLabel } from '../reports/report-sections';
import { logger } from '../utils/logger';
import { alertsCreated } from '../utils/metrics';
import { PERIOD_PATTERN } from '../utils/period';

import { defisitwatchService } from './defisitwatch-service';
import { queueMails } from './mail-outbox';
import { recipientsOf } from './notification-service';
import { getUserScope } from './scope-service';

/**
 * IRF alerts. The one definition of the score and its red and orange bands is
 * `defisitwatch-service.getWatchlist`. A region gets at most one alert per month
 * and category; people answer it in the alert inbox.
 */

export type AlertCategory = 'red' | 'orange';

export interface AlertEvaluationResult {
  /** Red and orange regions in this run. */
  evaluated: number;
  /** New, or back after they had gone away. */
  created: number;
  /** Open alerts that no longer hold, for example after a corrected upload. */
  resolved: number;
  skipped?: 'disabled' | 'coverage';
  reported?: number;
  expected?: number;
}

const SYSTEM = 'system:alerts';
export const RESOLVED_NOTE = 'Ditutup otomatis: wilayah tidak lagi berstatus demikian pada periode ini';
export const RETURNED_NOTE = 'Dibuka otomatis: setelah perubahan data, wilayah kembali berstatus demikian';

export async function evaluateAlerts(period: string): Promise<AlertEvaluationResult> {
  const config = loadAlertConfig();
  if (!config.enabled) return { evaluated: 0, created: 0, resolved: 0, skipped: 'disabled' };
  if (!PERIOD_PATTERN.test(period)) throw new Error(`Invalid alert period: ${period}`);

  // Kabupaten/kota only. Too few reports say nothing about the ranking behind the score.
  const watchlist = await defisitwatchService.getWatchlist(period);
  const expected = watchlist.length;
  const reported = watchlist.filter((item) => item.category !== 'unreported').length;
  if (expected === 0 || reported / expected < config.minCoverage) {
    logger.warn({ period, reported, expected, minCoverage: config.minCoverage }, '[alerts] Reporting coverage below threshold; alert evaluation skipped');
    return { evaluated: 0, created: 0, resolved: 0, skipped: 'coverage', reported, expected };
  }

  const candidates = watchlist.filter((item): item is typeof item & { category: AlertCategory; irf: number } => item.category === 'red' || item.category === 'orange');
  const { created, resolved } = await inTransaction(async (client) => {
    const values = [
      period, candidates.map((item) => item.regionId), candidates.map((item) => item.category), candidates.map((item) => item.irf),
      candidates.map((item) => JSON.stringify([item.topReason])),
    ];
    const candidate = "($1 || '-01')::date AS period, c.* FROM unnest($2::text[], $3::text[], $4::numeric[], $5::jsonb[]) AS c(region_id, category, irf, reasons)";
    // A correction may leave a region red with other figures.
    await client.query(
      `UPDATE fiscal_alert_events e SET irf = c.irf, reasons = c.reasons FROM (SELECT ${candidate}) c
        WHERE e.region_id = c.region_id::uuid AND e.period = c.period AND e.category = c.category AND e.status <> 'closed' AND (e.irf, e.reasons) IS DISTINCT FROM (c.irf, c.reasons)`,
      values,
    );
    // The unique key on region, month and category makes this safe to repeat. An alert that went away by itself and
    // comes back is new again; one that a person closed stays closed.
    const { rows: current } = await client.query<{ id: string; category: AlertCategory }>(
      `INSERT INTO fiscal_alert_events AS e (region_id, period, category, irf, reasons)
       SELECT c.region_id::uuid, c.period, c.category, c.irf, c.reasons FROM (SELECT ${candidate}) c
       ON CONFLICT (region_id, period, category) DO UPDATE
         SET irf = EXCLUDED.irf, reasons = EXCLUDED.reasons, status = 'open', status_note = $6, status_changed_by = '${SYSTEM}', status_changed_at = NOW(), digested_at = NULL
         WHERE e.status = 'closed' AND e.status_changed_by = '${SYSTEM}'
       RETURNING id::text, category`,
      [...values, RETURNED_NOTE],
    );
    await client.query('DELETE FROM alert_reads WHERE alert_id = ANY($1::uuid[])', [current.map((alert) => alert.id)]);
    // Nor does the system close what a person opened again.
    const closed = await client.query(
      `UPDATE fiscal_alert_events e SET status = 'closed', status_note = $4, status_changed_by = '${SYSTEM}', status_changed_at = NOW()
        WHERE e.period = ($1 || '-01')::date AND e.status = 'open' AND COALESCE(e.status_changed_by, '${SYSTEM}') = '${SYSTEM}'
          AND NOT EXISTS (SELECT 1 FROM unnest($2::text[], $3::text[]) AS c(region_id, category) WHERE c.region_id = e.region_id::text AND c.category = e.category)`,
      [period, values[1], values[2], RESOLVED_NOTE],
    );
    for (const { category } of current) alertsCreated.inc({ category });
    return { created: current.length, resolved: closed.rowCount ?? 0 };
  });
  return { evaluated: candidates.length, created, resolved, reported, expected };
}

interface DigestRow {
  id: string;
  region_id: string;
  region: string;
  province: string | null;
  period: string;
  category: AlertCategory;
  irf: string;
}

const LISTED = 20;
const CATEGORY_LABELS: Record<AlertCategory, string> = { red: 'Merah', orange: 'Oranye' };

/** Every morning: one mail for each person who wants it, about the new alerts in their own regions. */
export async function sendAlertDigest(): Promise<number> {
  return inTransaction(async (client) => {
    const { rows } = await client.query<DigestRow>(
      `SELECT e.id::text, e.region_id::text, r.name AS region, p.name AS province, to_char(e.period, 'YYYY-MM') AS period, e.category, e.irf
         FROM fiscal_alert_events e JOIN regions r ON r.id = e.region_id LEFT JOIN regions p ON p.id = r.parent_id
        WHERE e.digested_at IS NULL AND e.status = 'open' ORDER BY (e.category = 'red') DESC, e.irf DESC, r.name FOR UPDATE OF e SKIP LOCKED`,
    );
    if (rows.length === 0) return 0;
    const mails = [];
    for (const person of await recipientsOf(client, 'alert_digest', 'email')) {
      const scope = await getUserScope({ id: person.id, role: person.role }, client);
      const mine = scope.unrestricted ? rows : rows.filter((row) => scope.regionIds.includes(row.region_id));
      if (mine.length === 0) continue;
      const red = mine.filter((row) => row.category === 'red').length;
      mails.push({
        kind: 'alert_digest',
        recipient: person.email,
        subject: `${mine.length} peringatan fiskal baru: ${red} Merah, ${mine.length - red} Oranye`,
        paragraphs: [
          `Yth. ${person.name},`,
          mine.slice(0, LISTED).map((row) => `${CATEGORY_LABELS[row.category]}, skor ${Math.round(Number(row.irf))}: ${row.region}${row.province ? `, ${row.province}` : ''} (${periodLabel(row.period)})`).join('\n')
            + (mine.length > LISTED ? `\n… dan ${mine.length - LISTED} lainnya` : ''),
          'Ringkasan ini dapat dimatikan di halaman Profil.',
        ],
        link: { label: 'Tindak lanjuti di Petakeu', path: '/alerts' },
        userId: person.id,
      });
    }
    await client.query('UPDATE fiscal_alert_events SET digested_at = NOW() WHERE id = ANY($1::uuid[])', [rows.map((row) => row.id)]);
    return queueMails(client, mails);
  });
}
