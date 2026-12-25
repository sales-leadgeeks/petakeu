import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { useReportPreviewData } from "../../hooks/useReportTemplates";
import { layoutOfTemplate } from "../../lib/report-layout";
import { formatPeriod } from "../analytics/analytics-utils";
import { ReportDocument } from "../report-document/ReportDocument";
import { QueryState, queryStateProps } from "../ui/QueryState";

import type { ReportTemplate } from "../../types/report-template";

const PREVIEW_ROWS = 8;
/** A4 in CSS pixels, and the margin of the PDF. */
const [PAGE_WIDTH, MARGIN] = [794, 53];

/** The report as it will be printed, with the figures of the latest month and scaled to the space there is. */
export function TemplatePreview({ template }: { template: Pick<ReportTemplate, "layout" | "branding"> }) {
  const query = useReportPreviewData();
  const frame = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 1, height: 0 });
  const report = useMemo(() => (query.data ? { ...query.data, layout: layoutOfTemplate(template) } : null), [query.data, template]);

  useLayoutEffect(() => {
    const [outer, inner] = [frame.current, paper.current];
    if (!outer || !inner) return;
    const fit = () => {
      const scale = Math.min(1, outer.clientWidth / PAGE_WIDTH);
      setSize({ scale, height: inner.offsetHeight * scale });
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [report]);

  return (
    <section aria-label="Pratinjau laporan" className="rounded-2xl border border-slate-200 bg-slate-200/70 p-3 dark:border-slate-800 dark:bg-slate-800/60">
      <p className="mb-3 text-xs text-slate-600 dark:text-slate-400">
        Pratinjau{report ? ` dengan angka ${formatPeriod(report.query.to)}. Tabel dipersingkat, dan pembagian halaman bisa berbeda.` : ""}
      </p>
      <QueryState {...queryStateProps(query, false)} loadingLabel="Memuat angka untuk pratinjau…" errorTitle="Pratinjau belum dapat ditampilkan.">
        {report && (
          <div ref={frame} style={{ height: size.height || undefined }} className="overflow-hidden rounded-sm shadow-lg">
            <div ref={paper} data-testid="template-preview" inert style={{ width: PAGE_WIDTH, padding: MARGIN, transform: `scale(${size.scale})`, transformOrigin: "top left" }} className="bg-white">
              <ReportDocument report={report} maxRows={PREVIEW_ROWS} />
            </div>
          </div>
        )}
      </QueryState>
    </section>
  );
}
