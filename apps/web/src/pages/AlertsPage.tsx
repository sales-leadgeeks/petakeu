import { AlertTriangle, CheckCheck, CheckCircle2, RotateCcw, UserPlus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { formatPeriod } from "../components/analytics/analytics-utils";
import { QueryState, queryStateProps } from "../components/ui/QueryState";
import { ScopeNotice } from "../components/ui/ScopeNotice";
import { SidePanel } from "../components/ui/SidePanel";
import { TablePagination } from "../components/ui/TablePagination";
import { Notice, inputClass, primaryButtonClass, secondaryButtonClass } from "../components/ui/form";
import { useAcknowledgeAlert, useAlertAssignees, useAlerts, useAssignAlert, useMarkAlertsRead, useReopenAlert } from "../hooks/useAlerts";
import { useUnreadCounts } from "../hooks/useNotifications";
import { useToast } from "../hooks/useToast";
import { useAuth } from "../lib/auth";
import { hasMinimumRouteRole } from "../config/routes";
import { formatDateTime, formatNumber } from "../lib/format";
import { useUrlFilters, type UrlFilterSpec } from "../lib/url-filters";

import type { Alert, AlertCategory, AlertStatus } from "../types/alert";

export const ALERT_STATUS_LABELS: Record<AlertStatus, string> = { open: "Terbuka", acknowledged: "Ditindaklanjuti", closed: "Ditutup" };
const CATEGORY_LABELS: Record<AlertCategory, string> = { red: "Merah", orange: "Oranye" };
const CATEGORY_CLASSES: Record<AlertCategory, string> = {
  red: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200",
  orange: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
};

interface AlertFilters extends Record<string, string | number> {
  status: AlertStatus;
  kategori: AlertCategory | "semua";
  milik: "semua" | "saya";
  hal: number;
}
const oneOf = <T extends string>(values: readonly T[]) => (raw: string) => ((values as readonly string[]).includes(raw) ? (raw as T) : null);
const FILTERS: UrlFilterSpec<AlertFilters> = {
  status: { default: "open", parse: oneOf(["open", "acknowledged", "closed"]) },
  kategori: { default: "semua", parse: oneOf(["semua", "red", "orange"]) },
  milik: { default: "semua", parse: oneOf(["semua", "saya"]) },
  hal: { default: 1, parse: (raw) => (/^[1-9]\d{0,3}$/.test(raw) ? Number(raw) : null) }
};

/** What to do with an alert, asked in the side panel. */
type Task = { kind: "acknowledge" | "reopen" | "assign"; alert: Alert };

export function AlertsPage() {
  const { role } = useAuth();
  const [filters, setFilters] = useUrlFilters(FILTERS);
  const [task, setTask] = useState<Task | null>(null);
  const alerts = useAlerts({
    status: filters.status, category: filters.kategori === "semua" ? undefined : filters.kategori, assigned: filters.milik === "saya" ? "me" : undefined, page: filters.hal
  });
  const unread = useUnreadCounts(true).data?.alerts ?? 0;
  const markRead = useMarkAlertsRead();
  const canAct = hasMinimumRouteRole(role, "operator");
  const { data = [], meta } = alerts.data ?? {};
  const pageCount = meta ? Math.max(1, Math.ceil(meta.total / meta.pageSize)) : 1;
  // Answering the last alert of the last page leaves that page empty.
  const pastTheEnd = meta !== undefined && !alerts.isPlaceholderData && filters.hal > pageCount;
  useEffect(() => {
    if (pastTheEnd) setFilters({ hal: pageCount });
  }, [pastTheEnd, pageCount, setFilters]);
  // An answered alert leaves the list and takes its buttons along.
  const heading = useRef<HTMLHeadingElement>(null);
  const answered = useRef(false);

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-12">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 ref={heading} tabIndex={-1} className="font-heading text-2xl outline-none font-bold tracking-tight text-slate-900 dark:text-slate-100">Peringatan fiskal</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Kabupaten/kota yang setorannya nol atau jauh di bawah rata-rata enam bulan sebelumnya. Peringatan tertutup sendiri bila unggahan perbaikan menghilangkan penyebabnya.
          </p>
        </div>
        {unread > 0 && (
          <button type="button" onClick={() => { markRead.mutate(undefined); heading.current?.focus(); }} disabled={markRead.isPending} className={`${secondaryButtonClass} shrink-0`}>
            <CheckCheck className="h-4 w-4" aria-hidden="true" />
            Tandai semua dibaca ({formatNumber(unread)})
          </button>
        )}
      </header>
      <ScopeNotice />

      <section aria-label="Daftar peringatan" className="rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div role="group" aria-label="Status peringatan" className="flex flex-wrap gap-1.5">
            {(Object.keys(ALERT_STATUS_LABELS) as AlertStatus[]).map((status) => (
              <button
                key={status}
                type="button"
                aria-pressed={filters.status === status}
                onClick={() => setFilters({ status, hal: 1 })}
                className={`rounded-full border px-3.5 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  filters.status === status
                    ? "border-emerald-700 bg-emerald-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                {ALERT_STATUS_LABELS[status]}{meta ? ` (${formatNumber(meta.counts[status])})` : ""}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-2">
              Kategori
              <select value={filters.kategori} onChange={(event) => setFilters({ kategori: event.target.value as AlertFilters["kategori"], hal: 1 })} className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800">
                <option value="semua">Semua</option>
                <option value="red">Merah</option>
                <option value="orange">Oranye</option>
              </select>
            </label>
            {canAct && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={filters.milik === "saya"} onChange={(event) => setFilters({ milik: event.target.checked ? "saya" : "semua", hal: 1 })} className="h-4 w-4 accent-emerald-700" />
                Ditugaskan kepada saya
              </label>
            )}
          </div>
        </div>
        <QueryState {...queryStateProps(alerts, data.length === 0)} loadingLabel="Memuat peringatan…" errorTitle="Gagal memuat peringatan." emptyTitle={filters.status === "open" ? "Tidak ada peringatan terbuka." : "Tidak ada peringatan di sini."}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {data.map((alert) => <AlertRow key={alert.id} alert={alert} canAct={canAct} onTask={(kind) => { answered.current = false; setTask({ kind, alert }); }} onRead={() => markRead.mutate([alert.id])} />)}
          </ul>
          {meta && pageCount > 1 && (
            <div className="border-t border-slate-100 p-4 dark:border-slate-800">
              <TablePagination
                label="Navigasi halaman peringatan"
                page={{ page: meta.page, pageCount, total: meta.total, start: (meta.page - 1) * meta.pageSize + 1, end: Math.min(meta.page * meta.pageSize, meta.total) }}
                onPageChange={(hal) => setFilters({ hal })}
              />
            </div>
          )}
        </QueryState>
      </section>
      {task && <TaskPanel key={`${task.kind}-${task.alert.id}`} task={task} onClose={() => setTask(null)} onAnswered={() => { answered.current = task.kind !== "assign"; setTask(null); }} returnFocusTo={() => (answered.current ? heading.current : null)} />}
    </div>
  );
}

const linkClass = "text-xs font-bold text-emerald-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:text-emerald-400";
const actionClass =
  "inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700";

function AlertRow({ alert, canAct, onTask, onRead }: { alert: Alert; canAct: boolean; onTask: (kind: Task["kind"]) => void; onRead: () => void }) {
  const isNew = alert.status === "open" && !alert.read;
  const map = `/map?${new URLSearchParams({ period: alert.period, region: alert.regionName }).toString()}`;
  return (
    <li data-testid="alert-row" data-status={alert.status} className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between ${isNew ? "bg-emerald-50/50 dark:bg-emerald-950/20" : ""}`}>
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${CATEGORY_CLASSES[alert.category]}`}>
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            {CATEGORY_LABELS[alert.category]}
          </span>
          <h2 className="break-words text-sm font-bold text-slate-900 dark:text-slate-100">{alert.regionName}</h2>
          {isNew && <span className="rounded-full bg-emerald-700 px-2 py-0.5 text-[11px] font-bold text-white">Baru</span>}
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {[alert.provinceName, formatPeriod(alert.period), `skor ${formatNumber(alert.irf)} dari 100`].filter(Boolean).join(" · ")}
        </p>
        <p className="text-sm text-slate-700 dark:text-slate-300">{alert.reasons.join(", ")}</p>
        {alert.assignee && <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Penanggung jawab: {alert.assignee.name}</p>}
        {alert.statusChangedAt && (
          <p className="break-words text-xs text-slate-600 dark:text-slate-400">
            {ALERT_STATUS_LABELS[alert.status]} oleh {alert.statusChangedBy ?? "Sistem"}, {formatDateTime(alert.statusChangedAt)}{alert.statusNote ? `: ${alert.statusNote}` : ""}
          </p>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5">
          <Link to={map} className={linkClass} aria-label={`Lihat ${alert.regionName} di peta`}>Lihat di peta</Link>
          {isNew && <button type="button" onClick={(event) => { (event.currentTarget.previousElementSibling as HTMLElement | null)?.focus(); onRead(); }} className={linkClass} aria-label={`Tandai ${alert.regionName} dibaca`}>Tandai dibaca</button>}
        </div>
      </div>
      {canAct && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {alert.status === "open" && (
            <button type="button" onClick={() => onTask("acknowledge")} className={actionClass} aria-label={`Tindak lanjuti ${alert.regionName}`}>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Tindak lanjuti
            </button>
          )}
          {alert.status !== "open" && (
            <button type="button" onClick={() => onTask("reopen")} className={actionClass} aria-label={`Buka lagi ${alert.regionName}`}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Buka lagi
            </button>
          )}
          {alert.status !== "closed" && (
            <button type="button" onClick={() => onTask("assign")} className={actionClass} aria-label={`${alert.assignee ? "Ganti" : "Pilih"} penanggung jawab ${alert.regionName}`}>
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              {alert.assignee ? "Ganti" : "Tugaskan"}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

const TASK_TEXTS = {
  acknowledge: { title: "Tindak lanjuti", submit: "Simpan", done: "Peringatan ditandai ditindaklanjuti", hint: "Misalnya siapa yang dihubungi, atau apa penyebabnya." },
  reopen: { title: "Buka lagi", submit: "Buka lagi", done: "Peringatan dibuka lagi", hint: "Misalnya mengapa peringatan ini belum selesai." }
} as const;

interface TaskPanelProps {
  task: Task;
  onClose: () => void;
  onAnswered: () => void;
  returnFocusTo: () => HTMLElement | null;
}

function TaskPanel({ task: { kind, alert }, onClose, onAnswered, returnFocusTo }: TaskPanelProps) {
  return (
    <SidePanel title={kind === "assign" ? "Tugaskan peringatan" : TASK_TEXTS[kind].title} description={`${alert.regionName}, ${formatPeriod(alert.period)}`} onClose={onClose} returnFocusTo={returnFocusTo}>
      {kind === "assign" ? <AssignForm alert={alert} onDone={onAnswered} /> : <NoteForm kind={kind} alert={alert} onDone={onAnswered} />}
    </SidePanel>
  );
}

function NoteForm({ kind, alert, onDone }: { kind: "acknowledge" | "reopen"; alert: Alert; onDone: () => void }) {
  const [note, setNote] = useState("");
  const { addToast } = useToast();
  const [acknowledge, reopen] = [useAcknowledgeAlert(), useReopenAlert()];
  const change = kind === "acknowledge" ? acknowledge : reopen;
  const texts = TASK_TEXTS[kind];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    change.mutate({ id: alert.id, note: note.trim() || undefined }, { onSuccess: () => { addToast("success", texts.done); onDone(); } });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="block space-y-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
        Catatan (opsional)
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={4} className={`${inputClass} h-auto py-2.5 font-normal`} />
        <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">{texts.hint} Terlihat oleh semua yang dapat melihat peringatan ini.</span>
      </label>
      {change.isError && <Notice tone="error">{change.error.message}</Notice>}
      <button type="submit" disabled={change.isPending} className={primaryButtonClass}>{change.isPending ? "Menyimpan…" : texts.submit}</button>
    </form>
  );
}

function AssignForm({ alert, onDone }: { alert: Alert; onDone: () => void }) {
  const { addToast } = useToast();
  const people = useAlertAssignees(alert.id);
  const assign = useAssignAlert();
  const [userId, setUserId] = useState(alert.assignee?.id ?? "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    assign.mutate({ id: alert.id, userId: userId || null }, {
      onSuccess: (updated) => {
        addToast("success", updated.assignee ? `Ditugaskan kepada ${updated.assignee.name}` : "Penanggung jawab dihapus");
        onDone();
      }
    });
  };
  return (
    <QueryState {...queryStateProps(people, false)} loadingLabel="Memuat daftar orang…" errorTitle="Gagal memuat daftar orang.">
      <form onSubmit={submit} className="space-y-4">
        <label className="block space-y-1.5 text-sm font-semibold text-slate-700 dark:text-slate-300">
          Penanggung jawab
          <select value={userId} onChange={(event) => setUserId(event.target.value)} className={inputClass}>
            <option value="">Belum ada</option>
            {(people.data ?? []).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
          <span className="block text-xs font-normal text-slate-500 dark:text-slate-400">Hanya operator dan admin yang cakupannya memuat wilayah ini. Mereka mendapat pemberitahuan.</span>
        </label>
        {assign.isError && <Notice tone="error">{assign.error.message}</Notice>}
        <button type="submit" disabled={assign.isPending || userId === (alert.assignee?.id ?? "")} className={primaryButtonClass}>{assign.isPending ? "Menyimpan…" : "Simpan"}</button>
      </form>
    </QueryState>
  );
}
