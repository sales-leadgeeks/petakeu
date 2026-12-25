import type { Geometry } from 'geojson';
import type { Anomaly } from './anomaly';
import type { Comparison, ComparisonMode, ComparisonWindows } from './comparison';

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
  classIndex: number | null;
  classLabel: string;
  /** Rupiah figures are absent in public mode. */
  value?: number | null;
  shareAmount?: number | null;
  netAmount?: number | null;
  /** False while the data is confirmed but not published. */
  isPublished?: boolean | null;
  /** Against an earlier period, when asked for. */
  comparison?: Comparison;
  /** Kabupaten/kota only: far from what it usually reports. */
  anomaly?: Anomaly;
}

export interface ChoroplethFeature {
  type: "Feature";
  id: string;
  /** The boundaries come from `/geo/boundaries`. */
  geometry: null;
  properties: ChoroplethFeatureProperties;
}

export interface QuantileBin {
  index: number;
  min: number;
  max: number;
  label: string;
}

export interface LegendRange {
  /** Omitted in public mode (rupiah boundaries are redacted). */
  min?: number;
  /** Omitted in public mode (rupiah boundaries are redacted). */
  max?: number;
  label: string;
}

export interface LegendDefinition {
  method: "quantile";
  bins: number[];
  labels: string[];
  ranges: LegendRange[];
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
