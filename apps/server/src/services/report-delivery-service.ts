import { rangeLabel } from '../reports/report-sections';

import { queueMails } from './mail-outbox';
import { notify } from './notification-service';
import { isAllowedRecipient } from './schedule-recipients';

import type { Queryable } from '../types/database';
import type { ReportSummary } from '../types/report';

/** What happens when a report is finished: tell who asked for it, or send it to the recipients of its schedule. */

export interface FinishedReport {
  id: string;
  requested_by: string | null;
  schedule_id: string | null;
  from: string;
  to: string;
}

interface ScheduleRow {
  name: string;
  recipients: string[];
  owner_id: string;
  owner_name: string;
  owner_email: string;
}

const rupiah = (value: number | null) => (value === null ? 'belum lapor' : `Rp ${value.toLocaleString('id-ID')}`);
const percent = (value: number | null) => (value === null ? 'tanpa target' : `${value.toLocaleString('id-ID', { maximumFractionDigits: 2 })}%`);

async function scheduleOf(db: Queryable, scheduleId: string): Promise<ScheduleRow | undefined> {
  const { rows } = await db.query<ScheduleRow>(
    `SELECT s.name, s.recipients, u.id::text AS owner_id, u.name AS owner_name, u.email AS owner_email
       FROM report_schedules s JOIN users u ON u.id = s.owner_id WHERE s.id = $1`,
    [scheduleId],
  );
  return rows[0];
}

export async function deliverReport(db: Queryable, report: FinishedReport, summary: ReportSummary): Promise<void> {
  const range = rangeLabel(report.from, report.to);
  const schedule = report.schedule_id ? await scheduleOf(db, report.schedule_id) : undefined;
  if (!schedule) {
    if (report.requested_by) {
      await notify(db, { ids: [report.requested_by] }, { kind: 'report', title: `Laporan ${range} siap diunduh`, link: `/reports?laporan=${report.id}`, linkLabel: 'Unduh laporan', dedupeKey: `report:${report.id}` });
    }
    return;
  }
  // The allowed domains may have changed since the schedule was saved.
  const recipients = schedule.recipients.filter((recipient) => isAllowedRecipient(recipient, schedule.owner_email));
  const queued = await queueMails(db, recipients.map((recipient) => ({
    kind: 'scheduled_report',
    recipient,
    subject: `${schedule.name}: ${range}`,
    paragraphs: [
      `Terlampir laporan "${schedule.name}" untuk ${range}.`,
      [
        `Setoran bruto: ${rupiah(summary.gross)}`, `Bagian provinsi: ${rupiah(summary.share)}`, `Netto: ${rupiah(summary.net)}`,
        `Capaian target: ${percent(summary.achievementPercentage)}`, `Wilayah dan bulan yang belum lapor: ${summary.missingData.missing} dari ${summary.missingData.expected}`,
      ].join('\n'),
      `Anda menerima surel ini karena ${schedule.owner_name} mencantumkan alamat Anda pada jadwal laporan di Petakeu. Hubungi ${schedule.owner_email} untuk berhenti menerimanya.`,
    ],
    reportId: report.id,
    dedupeKey: `scheduled:${report.id}:${recipient}`,
  })));
  // Without a mail server the report is still made; its owner finds it among their reports.
  const problem = queued > 0 ? null : 'Laporan dibuat, tetapi tidak dikirim karena server surel belum diatur atau tidak ada penerima yang diizinkan';
  await db.query("UPDATE report_schedules SET last_status = CASE WHEN $2::text IS NULL THEN 'sent' ELSE 'failed' END, last_error = $2 WHERE id = $1", [report.schedule_id, problem]);
  if (problem) await tellOwner(db, schedule, `failed:${report.id}`, `Laporan "${schedule.name}" tidak terkirim`, `${problem}. Unduh laporannya di Petakeu.`);
}

export async function reportFailed(db: Queryable, report: FinishedReport, reason: string): Promise<void> {
  const range = rangeLabel(report.from, report.to);
  const schedule = report.schedule_id ? await scheduleOf(db, report.schedule_id) : undefined;
  if (schedule) {
    await db.query("UPDATE report_schedules SET last_status = 'failed', last_error = $2 WHERE id = $1", [report.schedule_id, reason]);
    await tellOwner(db, schedule, `failed:${report.id}`, `Laporan "${schedule.name}" untuk ${range} gagal dibuat`, reason);
  } else if (report.requested_by) {
    await notify(db, { ids: [report.requested_by] }, { kind: 'report', title: `Laporan ${range} gagal dibuat`, body: reason, link: `/reports?laporan=${report.id}`, dedupeKey: `report:${report.id}` });
  }
}

/** A mail server refused a scheduled report, or never said whether it took it. */
export async function mailUndelivered(db: Queryable, mail: { reportId: string; recipient: string; status: 'failed' | 'unknown' }): Promise<void> {
  const { rows } = await db.query<{ schedule_id: string | null }>('SELECT schedule_id::text FROM report_jobs WHERE id = $1', [mail.reportId]);
  const scheduleId = rows[0]?.schedule_id;
  const schedule = scheduleId ? await scheduleOf(db, scheduleId) : undefined;
  if (!schedule) return;
  const reason = mail.status === 'failed'
    ? `Server surel menolak alamat ${mail.recipient}. Periksa penulisannya di jadwal`
    : `Tidak diketahui apakah ${mail.recipient} menerima laporan, karena sambungan ke server surel terputus. Laporan tidak dikirim ulang secara otomatis`;
  await db.query("UPDATE report_schedules SET last_status = 'failed', last_error = $2 WHERE id = $1", [scheduleId, reason]);
  await tellOwner(db, schedule, `undelivered:${mail.reportId}:${mail.recipient}`, `Laporan "${schedule.name}" tidak sampai ke semua penerima`, `${reason}.`);
}

const tellOwner = (db: Queryable, schedule: ScheduleRow, dedupeKey: string, title: string, body: string) =>
  notify(db, { ids: [schedule.owner_id] }, { kind: 'schedule', title, body, link: '/reports?tab=jadwal', linkLabel: 'Buka jadwal laporan', dedupeKey });
