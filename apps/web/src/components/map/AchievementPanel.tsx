import { formatPercent } from "../analytics/analytics-utils";

import { PanelBody } from "./MapPanel";

import type { CSSProperties } from "react";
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
    <section aria-labelledby="month-achievement-heading">
      <h2 id="month-achievement-heading" className="font-heading text-xl font-bold tracking-tight">Capaian Realisasi Bulan Ini</h2>
      <p className="mt-0.5 text-sm text-(--ink)/80">Realisasi dibanding target, {periodLabel}</p>
      <div className="mt-5">
        <PanelBody status={status} onRetry={onRetry} query={analytics}>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
            <div className="ls-dial w-44 shrink-0" style={{ "--p": Math.max(0, Math.min(100, achievement ?? 0)) } as CSSProperties}>
              <span className="font-heading text-3xl font-extrabold tracking-tight tabular-nums" data-testid="gauge-value">{formatPercent(achievement)}</span>
            </div>
            <p className="max-w-40 text-sm font-medium">
              {achievement !== null ? "Tercapai dari target" : totalTarget === null ? "Belum ada target untuk periode ini" : "Wilayah yang bertarget belum melapor"}
            </p>
          </div>
        </PanelBody>
      </div>
    </section>
  );
}
