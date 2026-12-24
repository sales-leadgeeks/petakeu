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
  classIndex: number | null;
  classLabel: string;
  /** Gross revenue. Rupiah figures are absent for the public. */
  value?: number | null;
  shareAmount?: number | null;
  netAmount?: number | null;
  /** False while the data is confirmed but not published. */
  isPublished?: boolean | null;
}

export interface ChoroplethFeature {
  type: "Feature";
  id: string;
  geometry?: GeoJSON.Geometry | null;
  properties: ChoroplethFeatureProperties;
}

export interface ChoroplethResponse {
  type: "FeatureCollection";
  features: ChoroplethFeature[];
  metadata: {
    period: string;
    level: 1 | 2;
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
