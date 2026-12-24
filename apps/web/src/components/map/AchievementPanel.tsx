import { formatPercent, gaugeArcPath } from "../analytics/analytics-utils";

import { PANEL_CARD, PanelBody } from "./MapPanel";

import type { useAnalytics } from "../../hooks/useAnalytics";
import type { MapStatus } from "./region-stat";

interface AchievementPanelProps {
  status: MapStatus;
  onRetry: () => void;
  analytics: ReturnType<typeof useAnalytics>;
  periodLabel: string;
}

/** The month's realization against target, for the regions that have a target. */
export function AchievementPanel({ status, onRetry, analytics, periodLabel }: AchievementPanelProps) {
  const { achievementPercentage: achievement = null, totalTarget = null } = analytics.data?.targetVsActual ?? {};
  return (
    <div className={`${PANEL_CARD} flex flex-col items-center text-center justify-between space-y-4`}>
      <div className="w-full text-left">
        <h2 className="text-lg font-bold text-slate-900 font-['Outfit'] dark:text-slate-100">Capaian Realisasi Bulan Ini</h2>
        <p className="text-xs text-slate-500 font-medium dark:text-slate-400">Realisasi dibanding target, {periodLabel}</p>
      </div>
      <PanelBody status={status} onRetry={onRetry} query={analytics}>
        <div className="flex flex-col items-center py-2">
          <svg className="w-44 h-24" viewBox="0 0 100 50" aria-hidden="true">
            <path d="M 10 50 A 40 40 0 0 1 90 50" fill="none" stroke="var(--color-chart-grid)" strokeWidth="12" strokeLinecap="round" />
            {achievement !== null && achievement > 0 && (
              <path d={gaugeArcPath(achievement)} fill="none" stroke="var(--color-brand-primary)" strokeWidth="12" strokeLinecap="round" />
            )}
          </svg>
          <span className="-mt-7 text-3xl font-extrabold text-slate-900 tracking-tight font-['Outfit'] tabular-nums dark:text-slate-100" data-testid="gauge-value">
            {formatPercent(achievement)}
          </span>
          <p className="text-[11px] text-slate-500 font-semibold dark:text-slate-400">
            {achievement !== null ? "Tercapai dari target" : totalTarget === null ? "Belum ada target untuk periode ini" : "Wilayah yang bertarget belum melapor"}
          </p>
        </div>
      </PanelBody>
    </div>
  );
}
