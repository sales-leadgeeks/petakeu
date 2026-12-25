import type { Anomaly, Comparison, ComparisonMode, ComparisonWindows } from "./comparison";

export interface LegendRange {
  /** Omitted by the server for public (non-viewer) requests: ranges carry no rupiah. */
  min?: number;
  max?: number;
  label: string;
}

export interface LegendDefinition {
  method: "quantile";
  bins: number[];
  labels: string[];
  ranges: LegendRange[];
}

/** `null` amounts and classes mean the region did not report; 0 is a reported zero. */
export interface ChoroplethFeatureProperties {
  regionId: string;
  code: string;
  name: string;
  centroid: [number, number];
  reported: boolean;
  /** Province level only: how many of its kabupaten/kota reported. */
  reportedRegencies?: number;
  expectedRegencies?: number;
  /** -1 for a reported zero, which is in none of the groups. */
  classIndex: number | null;
  classLabel: string;
  /** Gross revenue. Rupiah figures are absent for the public. */
  value?: number | null;
  shareAmount?: number | null;
  netAmount?: number | null;
  /** False while the data is confirmed but not published. */
  isPublished?: boolean | null;
  /** Against an earlier period; not for the public. */
  comparison?: Comparison;
  /** Far from what the kabupaten/kota usually reports. */
  anomaly?: Anomaly;
}

export interface ChoroplethFeature {
  type: "Feature";
  id: string;
  /** Null in the app: the boundaries come from `/geo/boundaries`. */
  geometry?: GeoJSON.Geometry | null;
  properties: ChoroplethFeatureProperties;
}

export interface ChoroplethResponse {
  type: "FeatureCollection";
  features: ChoroplethFeature[];
  metadata: {
    period: string;
    level: 1 | 2;
    /** The province that is shown, when it is only one. */
    parent?: { id: string; name: string };
    comparison?: ComparisonWindows & { mode: ComparisonMode; total: Comparison };
    /** Computed by the server so every page shows the same total. */
    totals: {
      reportedRegencies: number;
      expectedRegencies: number;
      unpublishedRegions?: number;
      gross?: number | null;
      share?: number | null;
      net?: number | null;
    };
    legend: LegendDefinition;
    public: boolean;
    warnings?: string[];
    scenario?: string;
  };
}
