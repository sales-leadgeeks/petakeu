import { useEffect, useState } from "react";

import { apiClient } from "../api/client";
import { ReportDocument } from "../components/report-document/ReportDocument";

import type { PrintableReport } from "../types/printable-report";

/**
 * `/print/report#<token>`: opened by the browser on the server that makes the
 * PDF. `data-print-state` tells it when to start.
 */
export function PrintReportPage() {
  const [report, setReport] = useState<PrintableReport | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    // Paper has no colour of its own.
    document.body.style.background = "#fff";
    let current = true;
    apiClient
      .getPrintableReport(window.location.hash.slice(1))
      .then(async (loaded) => {
        if (!current) return;
        document.title = loaded.layout.title;
        setReport(loaded);
        // Text measured in another font would move afterwards, and a logo would be missing.
        await new Promise(requestAnimationFrame);
        await Promise.all([document.fonts?.ready, ...Array.from(document.images, (image) => image.decode().catch(() => undefined))]);
        if (current) setState("ready");
      })
      .catch(() => current && setState("failed"));
    return () => {
      current = false;
    };
  }, []);

  return (
    <main data-print-state={state} className="bg-white">
      {report ? <ReportDocument report={report} /> : <p className="p-8 text-sm text-slate-600">{state === "failed" ? "Laporan tidak dapat ditampilkan." : "Memuat laporan…"}</p>}
    </main>
  );
}
