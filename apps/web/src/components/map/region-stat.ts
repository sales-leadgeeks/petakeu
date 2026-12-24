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
    unpublished: properties.isPublished === false
  };
}

/** Fill of regions without a report: outside the class palette, so it is never read as "low". */
export const UNREPORTED_COLOR = "#cbd5e1";
export const UNREPORTED_LABEL = "Belum lapor";
