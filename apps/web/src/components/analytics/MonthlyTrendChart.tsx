import { useState } from "react";
import { Area, AreaChart, CartesianGrid, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Rupiah } from "../ui/Rupiah";
import { AMOUNT_BASIS_LABELS } from "../../lib/labels";

import { AnalyticsSection } from "./AnalyticsSection";
import { ChartDataTable, ChartViewToggle } from "./ChartDataTable";
import { formatAmount, formatPeriod } from "./analytics-utils";

import type { AnalyticsAmountBasis, AnalyticsTrendPoint } from "../../types/analytics";

interface MonthlyTrendChartProps {
  data: AnalyticsTrendPoint[];
  amountBasis?: AnalyticsAmountBasis;
}

export function MonthlyTrendChart({ data, amountBasis = "gross" }: MonthlyTrendChartProps) {
  const [showTable, setShowTable] = useState(false);
  const hasData = data.some((point) => point.actual !== null || point.target !== null);
  // Targets are set on gross revenue; next to share or net they would mislead.
  const showTarget = amountBasis === "gross";
  // Revenue without a target is not progress towards one, so the two lines cannot simply be compared.
  const partlyTargeted = showTarget && data.some((point) => point.target !== null && point.targetedGross !== point.actual);

  return (
    <AnalyticsSection
      action={hasData ? <ChartViewToggle showTable={showTable} onChange={setShowTable} /> : undefined}
      title="Tren pendapatan bulanan"
      description={
        showTarget
          ? `Realisasi setoran dan target tiap bulan. Bulan tanpa laporan dibiarkan kosong.${partlyTargeted ? " Sebagian realisasi belum memiliki target; lihat tabel untuk realisasi yang bertarget." : ""}`
          : `Realisasi ${AMOUNT_BASIS_LABELS[amountBasis].toLowerCase()} tiap bulan. Target hanya tersedia untuk basis bruto.`
      }
      eyebrow="Tren"
    >
      {!hasData ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-sm text-slate-500">
          Data tren bulanan belum tersedia untuk periode ini.
        </div>
      ) : showTable ? (
        <ChartDataTable
          caption="Data tren realisasi dan target pendapatan bulanan"
          rows={data}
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
            <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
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
                formatter={(value, name) => [formatAmount(Number(value)), name === "actual" ? "Realisasi" : "Target"]}
                contentStyle={{ borderRadius: 14, borderColor: "var(--color-chart-tooltip-border)", fontSize: 12 }}
              />
              <Legend formatter={(value) => (value === "actual" ? "Realisasi" : "Target")} wrapperStyle={{ fontSize: 12 }} />
              <Area type="monotone" dataKey="actual" stroke="var(--color-chart-actual-strong)" strokeWidth={2.5} fill="url(#analytics-actual-fill)" dot={{ r: 3 }} />
              {showTarget && <Line type="monotone" dataKey="target" stroke="var(--color-chart-target)" strokeWidth={2} strokeDasharray="6 5" dot={{ r: 2 }} />}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </AnalyticsSection>
  );
}
