import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";

import { apiClient } from "../../api/client";
import { hasMinimumRouteRole } from "../../config/routes";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { reportingDetailQueryKey } from "../../hooks/useReportingNote";
import { useAuth } from "../../lib/auth";
import { REPORTING_STATUS_LABELS, UNPUBLISHED_LABEL } from "../../lib/labels";
import { Button } from "../ui/button";
import { QueryState, queryStateProps } from "../ui/QueryState";
import { Rupiah } from "../ui/Rupiah";

import { formatPeriod, formatUpdatedAt } from "./analytics-utils";
import { ReportingNotePanel } from "./ReportingNotePanel";

import type { SelectedReportingCell } from "./ReportingMatrixTable";

export function ReportingDetailDrawer({ selection, revenueTypes, onClose }: { selection: SelectedReportingCell | null; revenueTypes: string[]; onClose: () => void }) {
  const { role } = useAuth();
  const detailQuery = useQuery({
    queryKey: [...reportingDetailQueryKey(selection?.regionId, selection?.period), revenueTypes],
    queryFn: () => apiClient.getReportingMatrixDetail(selection?.regionId as string, selection?.period as string, revenueTypes),
    enabled: Boolean(selection),
    staleTime: 5 * 60 * 1000
  });
  const asideRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  useFocusTrap(asideRef, { active: Boolean(selection), initialFocusRef: closeBtnRef, onEscape: onClose });
  if (!selection) return null;

  const detail = detailQuery.data;
  const source = detail?.importMetadata;
  return (
    <aside
      ref={asideRef}
      className="fixed inset-y-0 right-0 z-[60] w-full max-w-md overflow-y-auto border-l border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      aria-labelledby="reporting-detail-title"
      aria-modal="true"
      role="dialog"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p id="reporting-detail-title" className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700 dark:text-emerald-400">Detail pelaporan</p>
          <h2 className="mt-1 text-lg font-extrabold text-slate-900 dark:text-slate-100">{selection.regionName}</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {detail?.bpsCode && `Kode BPS ${detail.bpsCode} · `}{formatPeriod(selection.period)} · {REPORTING_STATUS_LABELS[selection.cell.status]}
          </p>
          {detail?.isPublished === false && (
            <p className="mt-2 inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              {UNPUBLISHED_LABEL}
            </p>
          )}
        </div>
        <Button ref={closeBtnRef} type="button" variant="outline" size="icon" aria-label="Tutup detail pelaporan" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="mt-6">
        <QueryState {...queryStateProps(detailQuery, false)} compact loadingLabel="Memuat rincian…" errorTitle="Rincian pelaporan belum dapat dimuat.">
          {detail && (
            <div className="space-y-4">
              <dl className="grid grid-cols-2 gap-3">
                {([["Bruto", detail.grossAmount], ["Bagian provinsi", detail.shareAmount], ["Netto", detail.netAmount], ["Target", detail.targetAmount]] as const).map(([label, value]) => (
                  <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</dt>
                    <dd className="mt-1 text-sm font-extrabold tabular-nums text-slate-900 dark:text-slate-100"><Rupiah value={value} /></dd>
                  </div>
                ))}
              </dl>
              {source && (
                <dl className="space-y-1 rounded-xl border border-slate-200 p-4 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  <div><dt className="inline font-bold">Berkas: </dt><dd className="inline">{source.filename ?? "—"}</dd></div>
                  <div><dt className="inline font-bold">Operator: </dt><dd className="inline">{source.importedBy ?? "—"}</dd></div>
                  <div><dt className="inline font-bold">Waktu: </dt><dd className="inline">{source.importedAt ? formatUpdatedAt(source.importedAt) : "—"}</dd></div>
                </dl>
              )}
              {detail.validationFindings.length > 0 && (
                <div>
                  <h3 className="text-xs font-extrabold text-slate-900 dark:text-slate-100">Temuan validasi</h3>
                  <ul className="mt-2 space-y-2">
                    {detail.validationFindings.map((finding, index) => (
                      <li key={`${finding.code ?? ""}-${index}`} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                        {finding.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ReportingNotePanel
                key={`${selection.regionId}:${selection.period}:${detail.note?.updatedAt ?? "none"}`}
                regionId={selection.regionId}
                period={selection.period}
                note={detail.note}
                canEdit={hasMinimumRouteRole(role, "operator")}
              />
            </div>
          )}
        </QueryState>
      </div>
    </aside>
  );
}
