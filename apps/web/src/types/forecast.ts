/** Why a region has no projection. */
export type ForecastReason = "incomplete_target" | "missing_months" | "short_history" | "no_pattern";

export interface RegionForecast {
  regionId: string;
  regionName: string;
  provinceId: string | null;
  provinceName: string | null;
  toDate: number | null;
  /** Of the whole year; null when it is not set for every month. */
  target: number | null;
  projected: number | null;
  low: number | null;
  high: number | null;
  /** As a share of the target, in percent. */
  achievement: { projected: number; low: number; high: number } | null;
  /** What part of a year the region usually has by this month, in percent. */
  usualShare: number | null;
  years: number[];
  /** How far the same method was off in those years, on average, in percent. */
  error: number | null;
  reason: ForecastReason | null;
  missing?: string[];
}

export interface Forecast {
  period: string;
  regions: RegionForecast[];
  /** Of the regions that have a projection. */
  total: { regions: number; projected: number; target: number; achievementPercentage: number | null } | null;
  withoutTarget: number;
}
