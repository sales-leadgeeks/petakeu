import { formatCurrencyCompact } from "../../lib/format";
import { formatPeriod } from "../analytics/analytics-utils";

import type { PrintableReport } from "../../types/printable-report";

const [WIDTH, HEIGHT] = [688, 210];
const PLOT = { left: 62, right: WIDTH - 8, top: 18, bottom: HEIGHT - 26 };

/** Clean steps from zero to at least `max`. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0];
  const rough = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= rough) ?? 10) * magnitude;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step);
}

/** Revenue by month as columns, with the target as a mark across each. For paper, so without anything to point at. */
export function MonthlyChart({ months }: Pick<PrintableReport, "months">) {
  const ticks = niceTicks(Math.max(0, ...months.flatMap((month) => [month.gross ?? 0, month.target ?? 0])));
  const top = ticks[ticks.length - 1] || 1;
  const y = (value: number) => PLOT.bottom - (Math.max(0, value) / top) * (PLOT.bottom - PLOT.top);
  const band = (PLOT.right - PLOT.left) / months.length;
  const bar = Math.min(24, band * 0.6);
  const highest = months.reduce((best, month, index) => ((month.gross ?? -1) > (months[best]?.gross ?? -1) ? index : best), 0);
  const labelled = new Set([highest, months.length - 1]);
  const hasTarget = months.some((month) => month.target !== null);
  return (
    <figure className="mb-3 break-inside-avoid">
      <figcaption className="mb-1 flex items-center gap-4 text-[8pt] text-slate-700">
        <span className="font-semibold">Setoran bruto per bulan</span>
        {hasTarget && (
          <>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#047857]" />Realisasi</span>
            <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-slate-800" />Target</span>
          </>
        )}
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full" role="img" aria-label={`Grafik setoran bruto per bulan, tertinggi ${formatPeriod(months[highest].period)}. Angkanya ada di tabel di bawah.`}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={PLOT.left} x2={PLOT.right} y1={y(tick)} y2={y(tick)} stroke={tick === 0 ? "#94a3b8" : "#e2e8f0"} />
            <text x={PLOT.left - 8} y={y(tick) + 3.5} textAnchor="end" fontSize="10" fill="#475569" className="tabular-nums">{tick === 0 ? "0" : formatCurrencyCompact(tick)}</text>
          </g>
        ))}
        {months.map((month, index) => {
          const center = PLOT.left + band * (index + 0.5);
          const height = PLOT.bottom - y(month.gross ?? 0);
          const radius = Math.min(4, height, bar / 2);
          return (
            <g key={month.period}>
              {month.gross !== null && height > 0 && (
                <path fill="#047857" d={`M${center - bar / 2} ${PLOT.bottom}v${-(height - radius)}q0 ${-radius} ${radius} ${-radius}h${bar - 2 * radius}q${radius} 0 ${radius} ${radius}v${height - radius}z`} />
              )}
              {month.gross === null && <text x={center} y={PLOT.bottom - 6} textAnchor="middle" fontSize="9" fill="#475569">belum lapor</text>}
              {month.target !== null && <line x1={center - bar / 2 - 5} x2={center + bar / 2 + 5} y1={y(month.target)} y2={y(month.target)} stroke="#ffffff" strokeWidth="5" />}
              {month.target !== null && <line x1={center - bar / 2 - 5} x2={center + bar / 2 + 5} y1={y(month.target)} y2={y(month.target)} stroke="#1e293b" strokeWidth="2" />}
              {labelled.has(index) && month.gross !== null && (
                <text x={center} y={Math.min(y(month.gross), month.target === null ? HEIGHT : y(month.target)) - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="#0f172a">{formatCurrencyCompact(month.gross)}</text>
              )}
              {(months.length <= 12 || index % 2 === 0) && (
                <text x={center} y={HEIGHT - 9} textAnchor="middle" fontSize="10" fill="#475569">{formatPeriod(month.period).replace(/ 20(\d\d)$/, " $1")}</text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
