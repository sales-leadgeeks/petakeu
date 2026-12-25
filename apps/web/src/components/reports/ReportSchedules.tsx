import { CalendarClock, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { useDeleteReportSchedule, useReportSchedules, useRunReportSchedule } from "../../hooks/useReportSchedules";
import { useToast } from "../../hooks/useToast";
import { useAuth } from "../../lib/auth";
import { formatDateTime } from "../../lib/format";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { QueryState, queryStateProps } from "../ui/QueryState";
import { SidePanel } from "../ui/SidePanel";
import { Notice, primaryButtonClass } from "../ui/form";

import { ScheduleForm } from "./ScheduleForm";
import { REPORT_TYPE_LABELS } from "./report-job-utils";
import { describeTime } from "./schedule-utils";

import type { ReportSchedule } from "../../types/report-schedule";

const actionClass =
  "inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700";

/** Reports that make and send themselves. */
export function ReportSchedules() {
  const { user } = useAuth();
  const { addToast } = useToast();
  const list = useReportSchedules();
  const run = useRunReportSchedule();
  const remove = useDeleteReportSchedule();
  const [editing, setEditing] = useState<ReportSchedule | "new" | null>(null);
  const [deleting, setDeleting] = useState<ReportSchedule | null>(null);
  const { data: schedules = [], meta } = list.data ?? {};

  const runNow = (schedule: ReportSchedule) =>
    run.mutate(schedule.id, {
      onSuccess: () => addToast("success", `Laporan "${schedule.name}" sedang dibuat dan akan dikirim ke penerimanya`),
      onError: (error) => addToast("error", error.message)
    });
  const confirmDelete = () =>
    deleting && remove.mutate(deleting.id, {
      onSuccess: () => addToast("success", "Jadwal dihapus"),
      onError: (error) => addToast("error", error.message),
      onSettled: () => setDeleting(null)
    });

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900" aria-labelledby="schedules-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id="schedules-title" className="font-heading text-lg font-bold text-slate-900 dark:text-slate-100">Laporan terjadwal</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Dibuat dan dikirim lewat surel dengan sendirinya. Jadwal bulanan melaporkan bulan sebelumnya, jadwal mingguan bulan yang sedang berjalan.
          </p>
        </div>
        <button type="button" onClick={() => setEditing("new")} disabled={!meta} className={`${primaryButtonClass} shrink-0`}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Buat jadwal
        </button>
      </div>
      {meta && !meta.mailConfigured && (
        <div className="mt-4">
          <Notice tone="info">Server surel belum diatur, jadi laporan terjadwal tetap dibuat tetapi tidak dikirim. Hasilnya ada di tab Laporan.</Notice>
        </div>
      )}
      <div className="mt-4">
        <QueryState {...queryStateProps(list, schedules.length === 0)} loadingLabel="Memuat jadwal…" errorTitle="Gagal memuat jadwal." emptyTitle="Belum ada jadwal." emptyDescription="Buat satu agar laporan rutin tidak perlu diminta lagi." compact>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {schedules.map((schedule) => (
              <li key={schedule.id} data-testid="schedule-row" className="flex flex-col gap-3 py-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-sm font-bold text-slate-900 dark:text-slate-100">{schedule.name}</h3>
                    <ScheduleState schedule={schedule} />
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-300">
                    <CalendarClock className="mr-1.5 inline h-4 w-4 text-slate-400" aria-hidden="true" />
                    {describeTime(schedule)}
                  </p>
                  <p className="break-words text-xs text-slate-600 dark:text-slate-400">
                    {schedule.format === "pdf" ? "PDF" : "Excel"}, {schedule.templateName ? `templat "${schedule.templateName}"` : REPORT_TYPE_LABELS[schedule.reportType].toLowerCase()}, untuk {schedule.recipients.join(", ")}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {schedule.enabled ? `Berikutnya ${formatDateTime(schedule.nextRunAt)}` : "Tidak berjalan"}
                    {schedule.lastRunAt && `. Terakhir ${formatDateTime(schedule.lastRunAt)}`}
                    {schedule.owner.id !== user?.id && `. Milik ${schedule.owner.name}`}
                  </p>
                  {schedule.lastError && <p className="break-words text-xs font-semibold text-rose-700 dark:text-rose-300">{schedule.lastError}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button type="button" onClick={() => runNow(schedule)} disabled={run.isPending || schedule.lastStatus === "running"} className={actionClass} aria-label={`Jalankan ${schedule.name} sekarang`}>
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Jalankan sekarang
                  </button>
                  <button type="button" onClick={() => setEditing(schedule)} className={actionClass} aria-label={`Ubah ${schedule.name}`}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Ubah
                  </button>
                  <button type="button" onClick={() => setDeleting(schedule)} className={actionClass} aria-label={`Hapus ${schedule.name}`}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Hapus
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </QueryState>
      </div>
      {editing && meta && (
        <SidePanel title={editing === "new" ? "Buat jadwal" : "Ubah jadwal"} onClose={() => setEditing(null)}>
          <ScheduleForm schedule={editing === "new" ? null : editing} domains={meta.recipientDomains} onDone={() => setEditing(null)} />
        </SidePanel>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="Hapus jadwal ini?"
        description={deleting && `"${deleting.name}" tidak akan dibuat dan dikirim lagi. Laporan yang sudah dibuat tetap ada.`}
        confirmLabel="Hapus jadwal"
        pending={remove.isPending}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}

const STATES = {
  off: ["Dihentikan", "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"],
  running: ["Sedang diproses", "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200"],
  failed: ["Bermasalah", "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"],
  sent: ["Aktif", "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"]
} as const;

function ScheduleState({ schedule }: { schedule: ReportSchedule }) {
  const [label, className] = STATES[!schedule.enabled ? "off" : schedule.lastStatus ?? "sent"];
  return <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${className}`}>{label}</span>;
}
