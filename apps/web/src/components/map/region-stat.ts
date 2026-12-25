import type { Anomaly, Comparison } from "../../types/comparison";
import type { ChoroplethFeatureProperties } from "../../types/geo";

export type MapStatus = "loading" | "success" | "empty" | "error";

export interface RegionStat {
  regionId: string;
  name: string;
  /** False when the region has no report; its amounts are then unknown, not zero. */
  reported: boolean;
  /** Gross amount; null without a report and for the public role (the server omits it). */
  value: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  classIndex: number | null;
  classLabel: string;
  /** Confirmed but not visible to the public yet. */
  unpublished: boolean;
  comparison: Comparison | null;
  anomaly: Anomaly | null;
  /** Provinces only: how many of their kabupaten/kota the amount covers. */
  coverage: { reported: number; expected: number } | null;
}

export function toRegionStat(properties: ChoroplethFeatureProperties): RegionStat {
  return {
    regionId: properties.regionId,
    name: properties.name,
    reported: properties.reported,
    value: properties.value ?? null,
    shareAmount: properties.shareAmount ?? null,
    netAmount: properties.netAmount ?? null,
    classIndex: properties.classIndex,
    classLabel: properties.classLabel,
    unpublished: properties.isPublished === false,
    comparison: properties.comparison ?? null,
    anomaly: properties.anomaly ?? null,
    coverage: properties.expectedRegencies === undefined ? null : { reported: properties.reportedRegencies ?? 0, expected: properties.expectedRegencies }
  };
}

/** Fill of regions without a report: outside the class palette, so it is never read as "low". */
export const UNREPORTED_COLOR = "#cbd5e1";
/** The same hatching as on the map, for legends. */
export const UNREPORTED_PATTERN = "repeating-linear-gradient(135deg, #94a3b8 0 1.5px, #e2e8f0 1.5px 5px)";
const UNREPORTED_LABEL = "Belum lapor";
/** Visitors cannot be told that a region did not report: it may have, and await publication. */
const NO_PUBLIC_DATA_LABEL = "Belum ada data publik";
export const missingLabel = (isPublic: boolean) => (isPublic ? NO_PUBLIC_DATA_LABEL : UNREPORTED_LABEL);
