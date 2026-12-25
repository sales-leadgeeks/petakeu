import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Rupiah } from "../ui/Rupiah";

import { AnalyticsSection } from "./AnalyticsSection";
import { ChartDataTable, ChartViewToggle } from "./ChartDataTable";
import { formatAmount, formatPercent } from "./analytics-utils";

import type { AnalyticsRegionMetric } from "../../types/analytics";

interface TargetVarianceChartProps {
  /** Largest gross first. */
  data: AnalyticsRegionMetric[];
}

const REGION_LIMIT = 10;
/** The full name stands in the tooltip and the table. */
const shortName = (name: string) => {
  const short = name.replace(/^Kabupaten /, "Kab. ");
  return short.length > 20 ? `${short.slice(0, 19)}…` : short;
};

export function TargetVarianceChart({ data }: TargetVarianceChartProps) {
  const targeted = data.filter((region) => region.target !== null);
  const chartData = targeted.slice(0, REGION_LIMIT);
  const [showTable, setShowTable] = useState(false);
  const table = (
    <ChartDataTable
      caption="Data target, realisasi, pencapaian, dan selisih per wilayah"
      rows={chartData}
      getRowKey={(row) => row.regionId}
      columns={[
        { key: "region", header: "Wilayah", render: (row) => row.regionName },
        { key: "actual", header: "Realisasi bruto", numeric: true, render: (row) => (row.targetedGross === null ? "Belum lapor" : <Rupiah value={row.targetedGross} compact={false} />) },
        { key: "target", header: "Target", numeric: true, render: (row) => <Rupiah value={row.target} compact={false} /> },
        { key: "achievement", header: "Pencapaian", numeric: true, render: (row) => formatPercent(row.achievementPercentage) },
        { key: "variance", header: "Selisih", numeric: true, render: (row) => <Rupiah value={row.variance} compact={false} /> }
      ]}
    />
  );

  return (
    <AnalyticsSection
      action={targeted.length > 0 ? <ChartViewToggle showTable={showTable} onChange={setShowTable} /> : undefined}
      title="Target dan realisasi per wilayah"
      description={
        targeted.length > REGION_LIMIT
          ? `${REGION_LIMIT} wilayah dengan realisasi terbesar dari ${targeted.length} wilayah yang memiliki target.`
          : "Wilayah yang memiliki target pada rentang terpilih, realisasi terbesar lebih dulu."
      }
      eyebrow="Target"
    >
      {targeted.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400">
          Belum ada target untuk rentang ini.
        </div>
      ) : showTable ? (
        table
      ) : (
        <div className="w-full" style={{ height: 56 + chartData.length * 34 }} role="img" aria-label="Grafik perbandingan target dan realisasi wilayah">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 12, left: 12, bottom: 4 }} barGap={2} barCategoryGap="22%">
              <CartesianGrid stroke="var(--color-chart-grid)" strokeDasharray="4 4" horizontal={false} />
              <XAxis type="number" tickFormatter={(value) => formatAmount(Number(value))} tickLine={false} axisLine={false} tick={{ fill: "var(--color-chart-axis)", fontSize: 11 }} />
              <YAxis type="category" dataKey="regionName" width={128} interval={0} tickFormatter={shortName} tickLine={false} axisLine={false} tick={{ fill: "var(--color-chart-axis-strong)", fontSize: 11 }} />
              <Tooltip
                formatter={(value, name) => [formatAmount(Number(value)), name === "targetedGross" ? "Realisasi" : "Target"]}
                contentStyle={{ borderRadius: 14, borderColor: "var(--color-chart-tooltip-border)", fontSize: 12 }}
              />
              <Legend verticalAlign="top" align="left" formatter={(value) => (value === "targetedGross" ? "Realisasi" : "Target")} wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
              <Bar dataKey="target" name="target" fill="var(--color-chart-target)" radius={[0, 4, 4, 0]} />
              <Bar dataKey="targetedGross" name="targetedGross" fill="var(--color-chart-actual)" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </AnalyticsSection>
  );
}
