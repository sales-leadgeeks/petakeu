import { RANKING_CRITERION_LABELS } from "../../lib/labels";
import { Rupiah } from "../ui/Rupiah";

import { AnalyticsSection } from "./AnalyticsSection";
import { formatPercent } from "./analytics-utils";

import type { AnalyticsRankedRegion, AnalyticsRankingCriterion } from "../../types/analytics";

interface RegionComparisonProps {
  topRegions: AnalyticsRankedRegion[];
  bottomRegions: AnalyticsRankedRegion[];
  criterion: AnalyticsRankingCriterion;
}

const PERCENT_CRITERIA: readonly AnalyticsRankingCriterion[] = ["target_achievement", "growth"];

function RegionList({ title, regions, criterion }: { title: string; regions: AnalyticsRankedRegion[]; criterion: AnalyticsRankingCriterion }) {
  const largest = Math.max(...regions.map((region) => Math.abs(region.rankingValue)), 0) || 1;
  return (
    <section aria-label={title} className="min-w-0">
      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h3>
      {regions.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Belum ada wilayah yang dapat diperingkat dengan kriteria ini.</p>
      ) : (
        <ol className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
          {regions.map((region) => (
            <li key={region.regionId} className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-baseline gap-x-2 py-2 text-xs">
              <span className="text-right font-semibold tabular-nums text-slate-600 dark:text-slate-300">{region.rank}.</span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-slate-900 dark:text-slate-100">{region.regionName}</span>
                {region.provinceName && <span className="text-slate-600 dark:text-slate-300">{region.provinceName}</span>}
              </span>
              <span className="text-right">
                <span className="block text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {PERCENT_CRITERIA.includes(criterion) ? formatPercent(region.rankingValue, criterion === "growth") : <Rupiah value={region.rankingValue} />}
                </span>
                {region.target !== null && criterion !== "target_achievement" && <span className="tabular-nums text-slate-600 dark:text-slate-300">capaian {formatPercent(region.achievementPercentage)}</span>}
              </span>
              <span className="col-span-2 col-start-2 mt-1 h-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
                <span className={`block h-full rounded-full ${region.rankingValue < 0 ? "bg-rose-600 dark:bg-rose-400" : "bg-emerald-600 dark:bg-emerald-500"}`} style={{ width: `${(Math.abs(region.rankingValue) / largest) * 100}%` }} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function RegionComparison({ topRegions, bottomRegions, criterion }: RegionComparisonProps) {
  // With few regions the same ones would stand on both sides.
  const top = new Set(topRegions.map((region) => region.regionId));
  const others = bottomRegions.filter((region) => !top.has(region.regionId));
  return (
    <AnalyticsSection
      title="Wilayah teratas dan terbawah"
      description={`Kabupaten/kota menurut ${RANKING_CRITERION_LABELS[criterion].toLowerCase()} pada rentang terpilih. Wilayah yang belum lapor tidak diperingkat.`}
      eyebrow="Peringkat"
    >
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
        <RegionList title="10 teratas" regions={topRegions} criterion={criterion} />
        {(others.length > 0 || topRegions.length === 0) && <RegionList title="10 terbawah, yang terendah lebih dulu" regions={others} criterion={criterion} />}
      </div>
    </AnalyticsSection>
  );
}
