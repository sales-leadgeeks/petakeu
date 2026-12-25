import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";

import { COMPARISON_LABELS, comparisonGap, describeWindows } from "../../lib/comparison";
import { formatNumber } from "../../lib/format";
import { cn } from "../../lib/utils";
import { Term } from "../ui/Term";
import { formatAmount, formatPercent, percentWidth, portionOf } from "../analytics/analytics-utils";

import { CoinPin } from "./CoinPin";
import { Figure } from "./Figure";

import type { MapStatus } from "./region-stat";
import type { ChoroplethResponse } from "../../types/geo";

interface KpiRowProps {
  status: MapStatus;
  isPublic: boolean;
  totals: ChoroplethResponse["metadata"]["totals"] | undefined;
  /** Against the chosen earlier period. */
  comparison: ChoroplethResponse["metadata"]["comparison"];
  /** "38 provinsi", or the province that is open. */
  area: string;
  periodLabel: string;
  /** Shown on hover while older figures stay visible after a failed refresh. */
  title?: string;
  /** The cards land one after the other, starting with this number. */
  order?: number;
  intro?: boolean;
}

/** The light in the color card follows the pointer. */
function followPointer(event: PointerEvent<HTMLElement>) {
  const { left, top } = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty("--mx", `${event.clientX - left}px`);
  event.currentTarget.style.setProperty("--my", `${event.clientY - top}px`);
}

/** The month as one total, what of it goes where, and how many regions it comes from. */
export function KpiRow({ status, isPublic, totals, comparison, area, periodLabel, title, order = 0, intro = false }: KpiRowProps) {
  const tube = useRef<HTMLElement>(null);
  const statusText =
    status === "loading" ? "—" : status === "error" ? "Gagal memuat" : status === "empty" || !totals ? "Belum ada data" : null;
  // The public role never sees rupiah, whatever is cached.
  const amount = (value: number | null | undefined) => (isPublic ? "Data terbatas" : statusText ?? formatAmount(value ?? null));
  const portion = (value: number | null | undefined) =>
    isPublic || statusText ? null : portionOf(value, totals?.gross);
  const netPortion = portion(totals?.net);
  const sharePortion = portion(totals?.share);
  const gross = amount(totals?.gross);
  const hasFigure = /\d/.test(gross);
  // The light, and the pin after it, wait until the figure has counted. Words do not count, so there they come once the card has landed.
  const [settled, setSettled] = useState(!intro);
  useEffect(() => {
    if (settled || status === "loading" || hasFigure) return;
    const timer = window.setTimeout(() => setSettled(true), 500);
    return () => window.clearTimeout(timer);
  }, [settled, status, hasFigure]);
  const reported = !statusText && totals && totals.expectedRegencies > 0 ? (100 * totals.reportedRegencies) / totals.expectedRegencies : 0;
  const landing = (index: number) => ({ className: intro ? "is-landing" : undefined, style: { "--i": order + index } as CSSProperties });
  const first = landing(0);
  const second = landing(1);

  return (
    <div className="grid gap-7 pt-9 sm:pt-11 xl:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)]" data-testid="kpi-grid">
      <div className={cn("relative min-w-0", first.className, intro && (settled ? "is-settled" : "is-waiting"))} style={first.style}>
        <div className="ls-color @container flex h-full flex-col [--r:40px]" title={title} onPointerMove={followPointer} data-testid="kpi-hero">
          <span className="ls-sheen" aria-hidden="true" />
          <div className="flex-1 px-6 pt-6 sm:px-9 sm:pt-8">
            <p className="text-sm font-semibold sm:text-base">Total Realisasi Bruto <Term id="bruto" /></p>
            <p className={cn("font-heading font-extrabold tabular-nums tracking-[-0.045em]", hasFigure || status === "loading" ? "figure" : "figure-words")} data-testid="kpi-gross">
              <Figure text={gross} tube={tube} intro={intro} onSettled={() => setSettled(true)} />
            </p>
            <div className="mt-2 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 text-sm font-medium">
              {comparison && (
                <span
                  title={describeWindows(comparison)}
                  className={comparison.total.percentage === null ? undefined : "ls-glass inline-flex items-center gap-1 px-3 py-1 font-bold [--r:99px]"}
                  data-testid="kpi-change"
                >
                  {comparison.total.percentage === null ? (
                    `${COMPARISON_LABELS[comparison.mode].short}: ${comparisonGap(comparison.total)?.toLowerCase()}`
                  ) : (
                    <>
                      <span>{formatPercent(comparison.total.percentage, true)}</span>
                      <span>{COMPARISON_LABELS[comparison.mode].short}</span>
                    </>
                  )}
                </span>
              )}
              {status !== "empty" && <span>Total periode {periodLabel}</span>}
            </div>
          </div>

          {/* The two parts of the total, on glass within it. */}
          <div className="ls-glass m-3 mt-5 px-4 pb-4 pt-3 [--r:36px] sm:m-4 sm:mt-6 sm:px-5 sm:pb-5 sm:pt-4">
            <div className="grid grid-cols-2 gap-4">
              <Part label="Setoran Bersih" term="netto" value={amount(totals?.net)} portion={netPortion} note="setelah bagian provinsi" testId="kpi-net" />
              <Part label="Bagian Provinsi" term="bagi-hasil" value={amount(totals?.share)} portion={sharePortion} note="dari total bruto" testId="kpi-cut" right />
            </div>
            {/* An empty tube would say zero, so none shows without portions. While they load its place is kept. */}
            {(netPortion !== null || (status === "loading" && !isPublic)) && (
              <div className={cn("ls-tube mt-3", netPortion === null && "invisible")} aria-hidden="true">
                <i ref={tube} className="origin-left" style={{ width: percentWidth(netPortion) }} />
              </div>
            )}
          </div>
        </div>
        {/* Beside the card, not in it: the card cuts off what goes beyond its edge. */}
        <CoinPin className="pointer-events-none absolute -top-11 right-1 w-[clamp(7.75rem,29%,12.5rem)] sm:-top-14 sm:right-6" />
      </div>

      <div className={cn("ls-well grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-6 p-5 [--r:44px] sm:p-7 xl:grid-cols-1 xl:content-between xl:justify-items-center xl:text-center", second.className)} style={second.style} title={title}>
        <p className="col-start-2 row-start-1 self-end text-sm font-semibold sm:text-base xl:col-start-1 xl:self-auto">
          Wilayah Melapor <Term id="belum-lapor" />
        </p>
        <div className="ls-dial col-start-1 row-span-2 row-start-1 w-32 sm:w-36 xl:row-span-1 xl:row-start-2 xl:w-56" style={{ "--p": reported } as CSSProperties}>
          <span className={cn("max-w-[62%] text-center font-heading font-extrabold leading-tight tracking-tight tabular-nums", statusText && statusText !== "—" ? "text-sm" : totals && totals.expectedRegencies > 99 ? "text-xl xl:text-3xl" : "text-3xl xl:text-6xl")} data-testid="kpi-regions">
            {statusText ?? `${formatNumber(totals!.reportedRegencies)}/${formatNumber(totals!.expectedRegencies)}`}
          </span>
        </div>
        <p className="col-start-2 row-start-2 self-start text-sm font-medium text-(--ink)/80 xl:col-start-1 xl:row-start-3">kabupaten/kota di {area}</p>
      </div>
    </div>
  );
}

interface PartProps {
  label: string;
  term: "netto" | "bagi-hasil";
  value: string;
  portion: number | null;
  note: string;
  testId: string;
  right?: boolean;
}

function Part({ label, term, value, portion, note, testId, right = false }: PartProps) {
  return (
    <div className={cn("min-w-0", right && "text-right")}>
      <p className="text-xs font-semibold sm:text-sm">{label} <Term id={term} /></p>
      <p className="font-heading text-xl font-extrabold tracking-tight tabular-nums sm:text-3xl" data-testid={testId}>{value}</p>
      <p className="mt-0.5 text-xs font-medium sm:text-sm">
        {portion !== null && <strong>{formatPercent(portion)}</strong>} {note}
      </p>
    </div>
  );
}
