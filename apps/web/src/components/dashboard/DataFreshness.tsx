import * as Tooltip from "@radix-ui/react-tooltip";
import classNames from "clsx";
import { Clock } from "lucide-react";
import { useState } from "react";

import { appConfig } from "../../config/app";
import { hasMinimumRouteRole } from "../../config/routes";
import { useMonthOverview } from "../../hooks/useAnalytics";
import { useRevenueTypeFilter } from "../../hooks/useRevenueTypes";
import { useFreshness } from "../../hooks/useFreshness";
import { formatUpdatedAt } from "../analytics/analytics-utils";

import type { UserRole } from "../../lib/auth";
import type { AnalyticsKpis } from "../../types/analytics";

const REFRESH_NOTE = "Tampilan diperbarui otomatis setiap 15 menit";

/** Below this share of reporting kab/kota the coverage badge warns. */
export const COVERAGE_WARN_THRESHOLD = 80;

export type CoverageBadge =
  | { kind: "empty"; label: string }
  | { kind: "incomplete"; label: string; title: string };

/**
 * Coverage badge rules: no badge without an expected count (null/0) or at/above the threshold;
 * a neutral "Belum ada data" when nothing was submitted (never "0%"); amber below the threshold.
 */
export function coverageBadgeFor(
  kpis: Pick<AnalyticsKpis, "reportingCoverage" | "reportingExpected" | "reportingSubmitted"> | undefined
): CoverageBadge | null {
  if (!kpis || kpis.reportingExpected <= 0) return null;
  const { reportingSubmitted: submitted, reportingExpected: expected, reportingCoverage: coverage } = kpis;
  if (submitted === 0) return { kind: "empty", label: "Belum ada data" };
  if (coverage >= COVERAGE_WARN_THRESHOLD) return null;
  // Rounded down, so a value just under the threshold never reads as "80%".
  return {
    kind: "incomplete",
    label: `Data belum lengkap (${coverage < 1 ? "<1" : Math.floor(coverage)}%)`,
    title: `${submitted}/${expected} kab/kota sudah melapor`
  };
}

interface DataFreshnessProps {
  /** Selected month (YYYY-MM); the coverage badge is only computed for a known period. */
  period?: string;
  role?: UserRole | null;
}

/**
 * "Data per …" chip: when the displayed data last changed (`GET /meta/freshness`), plus a
 * coverage badge for the selected period from `/analytics/overview` (viewer+, not in public mode).
 */
export function DataFreshness({ period, role = null }: DataFreshnessProps) {
  const [open, setOpen] = useState(false);
  const freshness = useFreshness();
  const dataAsOf = freshness.data?.dataAsOf ?? null;
  const label = dataAsOf ? `Data per ${formatUpdatedAt(dataAsOf)}` : "Data per —";

  const coverageEnabled = Boolean(period) && !appConfig.publicMode && hasMinimumRouteRole(role, "viewer");
  // Shares the cache entry of the map and the reports page.
  const [revenueTypes] = useRevenueTypeFilter();
  const analytics = useMonthOverview(period, revenueTypes, { enabled: coverageEnabled });
  const coverageReady = coverageEnabled && analytics.isSuccess && !analytics.isPlaceholderData;
  const badge = coverageReady ? coverageBadgeFor(analytics.data?.kpis) : null;

  return (
    <div className="inline-flex items-center gap-2">
      <Tooltip.Provider delayDuration={200}>
        <Tooltip.Root open={open} onOpenChange={setOpen}>
          {/* By itself it opens for a mouse only, and closes when it is pressed. */}
          <Tooltip.Trigger asChild onPointerDown={(event) => event.preventDefault()} onClick={(event) => { event.preventDefault(); setOpen(true); }}>
            <button
              type="button"
              data-testid="data-freshness"
              aria-label={`${label}. ${REFRESH_NOTE}`}
              className="hidden sm:inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] font-semibold text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
            >
              <Clock className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
              {/* Where the bar is too narrow for it, the tooltip has it. */}
              <span className="hidden @min-[66rem]/topbar:inline">{label}</span>
            </button>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              sideOffset={6}
              className="z-[9999] rounded-xl bg-slate-900 px-3 py-2 text-[11px] font-medium text-white shadow-lg dark:bg-slate-100 dark:text-slate-900"
            >
              <span className="block">{label}</span>
              {REFRESH_NOTE}
              <Tooltip.Arrow className="fill-slate-900 dark:fill-slate-100" />
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>

      {badge && (
        <span
          role="status"
          data-testid="coverage-badge"
          data-kind={badge.kind}
          title={badge.kind === "incomplete" ? `${badge.label}: ${badge.title}` : badge.label}
          className={classNames(
            "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full sm:border sm:px-2.5 sm:py-1 text-[11px] font-bold",
            badge.kind === "incomplete"
              ? "sm:border-amber-300 sm:bg-amber-50 text-amber-900 dark:sm:border-amber-700 dark:sm:bg-amber-900/30 dark:text-amber-300"
              : "sm:border-slate-200 sm:bg-slate-50 text-slate-600 dark:sm:border-slate-700 dark:sm:bg-slate-800 dark:text-slate-400"
          )}
        >
          <span
            className={classNames(
              "h-2.5 w-2.5 shrink-0 rounded-full sm:h-2 sm:w-2",
              badge.kind === "incomplete" ? "bg-amber-500" : "bg-slate-400"
            )}
            aria-hidden="true"
          />
          <span className="sr-only @min-[52rem]/topbar:not-sr-only">{badge.label}</span>
        </span>
      )}
    </div>
  );
}
