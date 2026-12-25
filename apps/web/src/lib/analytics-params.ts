import { normalizeAnalyticsPeriod } from "../components/analytics/analytics-utils";

import { parseComparisonMode } from "./comparison";

import type { AnalyticsAmountBasis, AnalyticsRankingCriterion } from "../types/analytics";
import type { ComparisonMode } from "../types/comparison";

/** Analytics filters as stored in the URL (`from`, `to`, `prov`, `rank`, `basis`, `jenis`, `cmp`). */
export interface AnalyticsParamValues {
  /** YYYY-MM, or "" for no lower bound. */
  from: string;
  /** YYYY-MM, or "" for no upper bound. */
  to: string;
  provinceIds: string[];
  ranking: AnalyticsRankingCriterion;
  amountBasis: AnalyticsAmountBasis;
  /** Empty means every type. */
  revenueTypes: string[];
  comparison: ComparisonMode;
}

export const ANALYTICS_PARAM_KEYS = ["from", "to", "prov", "rank", "basis", "jenis", "cmp"] as const;

const RANKING_VALUES: readonly AnalyticsRankingCriterion[] = [
  "total",
  "average_monthly",
  "target_achievement",
  "growth",
  "surplus",
  "deficit"
];
const BASIS_VALUES: readonly AnalyticsAmountBasis[] = ["gross", "share", "net"];
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
// Region ids are UUIDs on the API; the MSW demo data uses short slugs ("prov-31"),
// so accept any URL-safe id token. The server still validates UUIDs.
const REGION_ID_PATTERN = /^[0-9A-Za-z][0-9A-Za-z_-]{0,63}$/;
// Matches the server's MAX_PROVINCE_FILTER_IDS.
const MAX_PROVINCE_IDS = 100;

export function analyticsParamDefaults(defaultPeriod: string | undefined): AnalyticsParamValues {
  const period = normalizeAnalyticsPeriod(defaultPeriod) ?? "";
  // The year so far.
  return { from: period && `${period.slice(0, 4)}-01`, to: period, provinceIds: [], ranking: "total", amountBasis: "gross", revenueTypes: [], comparison: "yoy" };
}

function parseMonth(raw: string | null, fallback: string): string {
  if (raw === null) return fallback;
  if (raw === "") return "";
  const normalized = normalizeAnalyticsPeriod(raw);
  return normalized && MONTH_PATTERN.test(normalized) ? normalized : fallback;
}

const REVENUE_TYPE_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export function parseRevenueTypes(raw: string | null): string[] {
  return [...new Set((raw ?? "").split(",").filter((code) => REVENUE_TYPE_PATTERN.test(code)))];
}

function parseProvinceIds(raw: string | null): string[] {
  if (!raw) return [];
  const ids = raw
    .split(",")
    .map((value) => value.trim())
    .filter((value) => REGION_ID_PATTERN.test(value));
  return [...new Set(ids)].slice(0, MAX_PROVINCE_IDS);
}

/** Read validated analytics filters from the URL; invalid values fall back to defaults, unknown keys are ignored. */
export function parseAnalyticsParams(searchParams: URLSearchParams, defaultPeriod: string | undefined): AnalyticsParamValues {
  const defaults = analyticsParamDefaults(defaultPeriod);
  // Links and saved views from before still have the former name.
  const rank = searchParams.get("rank")?.replace("monthly_average", "average_monthly");
  const basis = searchParams.get("basis");
  return {
    from: parseMonth(searchParams.get("from"), defaults.from),
    to: parseMonth(searchParams.get("to"), defaults.to),
    provinceIds: parseProvinceIds(searchParams.get("prov")),
    ranking: RANKING_VALUES.includes(rank as AnalyticsRankingCriterion) ? (rank as AnalyticsRankingCriterion) : defaults.ranking,
    amountBasis: BASIS_VALUES.includes(basis as AnalyticsAmountBasis) ? (basis as AnalyticsAmountBasis) : defaults.amountBasis,
    revenueTypes: parseRevenueTypes(searchParams.get("jenis")),
    comparison: parseComparisonMode(searchParams.get("cmp")) ?? defaults.comparison
  };
}

/** URL entries for the filters, omitting every key whose value equals its default. */
export function serializeAnalyticsParams(values: AnalyticsParamValues, defaults: AnalyticsParamValues): Record<string, string> {
  const entries: Record<string, string> = {};
  if (values.from !== defaults.from) entries.from = values.from;
  if (values.to !== defaults.to) entries.to = values.to;
  if (values.provinceIds.join(",") !== defaults.provinceIds.join(",")) entries.prov = values.provinceIds.join(",");
  if (values.ranking !== defaults.ranking) entries.rank = values.ranking;
  if (values.amountBasis !== defaults.amountBasis) entries.basis = values.amountBasis;
  if (values.revenueTypes.length > 0) entries.jenis = values.revenueTypes.join(",");
  if (values.comparison !== defaults.comparison) entries.cmp = values.comparison;
  return entries;
}

/** Replace the analytics keys in `current` with `values`, keeping every other key (`period`, `region`, …). */
export function mergeAnalyticsParams(
  current: URLSearchParams,
  values: AnalyticsParamValues,
  defaults: AnalyticsParamValues
): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const key of ANALYTICS_PARAM_KEYS) next.delete(key);
  for (const [key, value] of Object.entries(serializeAnalyticsParams(values, defaults))) next.set(key, value);
  return next;
}
