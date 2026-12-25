import { useState } from "react";
import { Area, AreaChart, CartesianGrid, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { SegmentedToggle } from "../map/SegmentedToggle";
import { Rupiah } from "../ui/Rupiah";
import { AMOUNT_BASIS_LABELS } from "../../lib/labels";

import { AnalyticsSection } from "./AnalyticsSection";
import { ChartDataTable, ChartViewToggle } from "./ChartDataTable";
import { formatAmount, formatPeriod } from "./analytics-utils";

import type { AnalyticsAmountBasis, AnalyticsTrendPoint } from "../../types/analytics";

const SERIES_LABELS: Record<string, string> = { actual: "Realisasi", targetedGross: "Realisasi yang bertarget", target: "Target" };
const MODES = [{ value: "cumulative", label: "Kumulatif" }, { value: "monthly", label: "Per bulan" }] as const;

interface MonthlyTrendChartProps {
  data: AnalyticsTrendPoint[];
  amountBasis?: AnalyticsAmountBasis;
}

export function MonthlyTrendChart({ data, amountBasis = "gross" }: MonthlyTrendChartProps) {
  const [showTable, setShowTable] = useState(false);
  const [mode, setMode] = useState<"cumulative" | "monthly">("cumulative");
  // One month has nothing to add up.
  const cumulative = mode === "cumulative" && data.length > 1;
  const points = cumulative ? data.map((point) => ({ ...point, ...point.cumulative })) : data;
  const hasData = data.some((point) => point.actual !== null || point.target !== null);
  // Targets are set on gross revenue; next to share or net they would mislead.
  const showTarget = amountBasis === "gross";
  // Revenue without a target is not progress towards one, so the two lines cannot simply be compared.
  const partlyTargeted = showTarget && data.some((point) => point.target !== null) && data.some((point) => point.actual !== null && (point.targetedGross ?? 0) !== point.actual);

  return (
    <AnalyticsSection
      action={hasData ? (
        <div className="flex flex-wrap items-center gap-2">
          {data.length > 1 && <SegmentedToggle label="Cara menjumlahkan" options={MODES} value={mode} onChange={setMode} size="sm" />}
          <ChartViewToggle showTable={showTable} onChange={setShowTable} />
        </div>
      ) : undefined}
      title={cumulative ? "Setoran kumulatif terhadap target" : "Setoran dan target tiap bulan"}
      description={
        showTarget
          ? `${cumulative ? `Jumlah sejak ${formatPeriod(data[0]?.period)}, sampai bulan terakhir yang dilaporkan.` : "Bulan tanpa laporan dibiarkan kosong."}${partlyTargeted ? ` Sebagian setoran belum memiliki target. ${cumulative ? "Bandingkan target dengan garis realisasi yang bertarget" : "Lihat tabel untuk setoran yang bertarget"}.` : ""}`
          : `Setoran ${AMOUNT_BASIS_LABELS[amountBasis].toLowerCase()}. Target hanya tersedia untuk basis bruto.`
      }
      eyebrow="Tren"
    >
      {!hasData ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
          Data tren bulanan belum tersedia untuk periode ini.
        </div>
      ) : showTable ? (
        <ChartDataTable
          caption="Data tren realisasi dan target pendapatan bulanan"
          rows={points}
          getRowKey={(row) => row.period}
          columns={[
            { key: "period", header: "Periode", render: (row) => formatPeriod(row.period) },
            { key: "actual", header: "Realisasi", numeric: true, render: (row) => <Rupiah value={row.actual} compact={false} /> },
            ...(showTarget
              ? [{ key: "target", header: "Target", numeric: true, render: (row: AnalyticsTrendPoint) => <Rupiah value={row.target} compact={false} /> }]
              : []),
            ...(partlyTargeted
              ? [{ key: "targeted", header: "Realisasi yang bertarget", numeric: true, render: (row: AnalyticsTrendPoint) => <Rupiah value={row.targetedGross} compact={false} /> }]
              : []),
            { key: "reported", header: "Wilayah melapor", numeric: true, render: (row) => row.reportedRegencies }
          ]}
        />
      ) : (
        <div className="h-72 w-full" role="img" aria-label="Grafik tren realisasi dan target pendapatan bulanan">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
              <defs>
                <linearGradient id="analytics-actual-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-chart-actual)" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="var(--color-chart-actual)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="4 4" vertical={false} />
              <XAxis dataKey="period" tickFormatter={formatPeriod} tickLine={false} axisLine={false} tick={{ fill: "var(--color-chart-axis)", fontSize: 11 }} />
              <YAxis tickFormatter={(value) => formatAmount(Number(value))} tickLine={false} axisLine={false} width={84} tick={{ fill: "var(--color-chart-axis)", fontSize: 11 }} />
              <Tooltip
                labelFormatter={(label) => formatPeriod(String(label))}
                formatter={(value, name) => [formatAmount(Number(value)), SERIES_LABELS[String(name)]]}
                contentStyle={{ borderRadius: 14, borderColor: "var(--color-chart-tooltip-border)", fontSize: 12 }}
              />
              <Legend formatter={(value) => SERIES_LABELS[String(value)]} wrapperStyle={{ fontSize: 12 }} />
              <Area type="monotone" dataKey="actual" stroke="var(--color-chart-actual)" strokeWidth={2.5} fill="url(#analytics-actual-fill)" dot={{ r: 3 }} />
              {partlyTargeted && cumulative && <Line type="monotone" dataKey="targetedGross" stroke="var(--color-chart-actual)" strokeWidth={2} strokeDasharray="2 4" dot={false} />}
              {showTarget && <Line type="monotone" dataKey="target" stroke="var(--color-chart-target)" strokeWidth={2} strokeDasharray="6 5" dot={{ r: 2 }} />}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </AnalyticsSection>
  );
}
