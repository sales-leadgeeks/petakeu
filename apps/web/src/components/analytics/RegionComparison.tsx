import { ArrowDown, ArrowUp } from "lucide-react";

import { RANKING_CRITERION_LABELS } from "../../lib/labels";
import { Rupiah } from "../ui/Rupiah";

import { AnalyticsSection } from "./AnalyticsSection";
import { formatPercent, percentWidth } from "./analytics-utils";

import type { AnalyticsRankedRegion, AnalyticsRankingCriterion } from "../../types/analytics";

interface RegionComparisonProps {
  topRegions: AnalyticsRankedRegion[];
  bottomRegions: AnalyticsRankedRegion[];
  criterion: AnalyticsRankingCriterion;
}

const PERCENT_CRITERIA: readonly AnalyticsRankingCriterion[] = ["target_achievement", "growth"];

function RegionList({
  title,
  regions,
  criterion,
  positive
}: {
  title: string;
  regions: AnalyticsRankedRegion[];
  criterion: AnalyticsRankingCriterion;
  positive: boolean;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 dark:border-slate-700 dark:bg-slate-800/40">
      <div className="flex items-center gap-2">
        <span className={`flex h-8 w-8 items-center justify-center rounded-xl ${positive ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
          {positive ? <ArrowUp className="h-4 w-4" aria-hidden="true" /> : <ArrowDown className="h-4 w-4" aria-hidden="true" />}
        </span>
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">{title}</h3>
      </div>
      {regions.length === 0 ? (
        <p className="mt-5 text-sm text-slate-500">Belum ada wilayah yang dapat diperingkat dengan kriteria ini.</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {regions.map((region) => (
            <li key={region.regionId} className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-extrabold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {region.rank}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                    <p className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{region.regionName}</p>
                    {region.provinceName && <span className="text-[11px] text-slate-500 dark:text-slate-400">{region.provinceName}</span>}
                  </div>
                  <p className="mt-1 text-sm font-bold tabular-nums text-slate-800 dark:text-slate-200">
                    {PERCENT_CRITERIA.includes(criterion) ? formatPercent(region.rankingValue, criterion === "growth") : <Rupiah value={region.rankingValue} />}
                  </p>
                  {region.target !== null && (
                    <>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700" aria-hidden="true">
                        <div className={`h-full rounded-full ${positive ? "bg-emerald-500" : "bg-rose-400"}`} style={{ width: percentWidth(region.achievementPercentage) }} />
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Capaian target {formatPercent(region.achievementPercentage)}</p>
                    </>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function RegionComparison({ topRegions, bottomRegions, criterion }: RegionComparisonProps) {
  return (
    <AnalyticsSection
      title="Wilayah teratas dan terbawah"
      description={`Kabupaten/kota menurut ${RANKING_CRITERION_LABELS[criterion].toLowerCase()} pada rentang terpilih. Wilayah yang belum lapor tidak diperingkat.`}
      eyebrow="Peringkat"
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <RegionList title="10 teratas" regions={topRegions} criterion={criterion} positive />
        <RegionList title="10 terbawah" regions={bottomRegions} criterion={criterion} positive={false} />
      </div>
    </AnalyticsSection>
  );
}
