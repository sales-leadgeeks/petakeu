/* Shared fixtures for MapRoute.test.tsx / MapPage.test.tsx (not a test file itself). */
import type { ChoroplethFeature, ChoroplethResponse } from "../../types/geo";

const B = 1_000_000_000;

function square(offset: number): GeoJSON.Polygon {
  return {
    type: "Polygon",
    coordinates: [
      [
        [106 + offset, -6],
        [106.5 + offset, -6],
        [106.5 + offset, -6.5],
        [106 + offset, -6.5],
        [106 + offset, -6]
      ]
    ]
  };
}

export const FIXTURE_REGIONS: Array<{ regionId: string; name: string; value: number; quantileClass: number }> = [
  { regionId: "city-denpasar", name: "Kota Denpasar", value: 1 * B, quantileClass: 0 },
  { regionId: "city-makassar", name: "Kota Makassar", value: 2 * B, quantileClass: 1 },
  { regionId: "city-semarang", name: "Kota Semarang", value: 3 * B, quantileClass: 2 },
  { regionId: "city-bandung", name: "Kota Bandung", value: 4 * B, quantileClass: 3 },
  { regionId: "city-jakarta", name: "DKI Jakarta", value: 500 * B, quantileClass: 4 },
  { regionId: "city-surabaya", name: "Kota Surabaya", value: 1000 * B, quantileClass: 4 }
];

export const FIXTURE_BOUNDARIES = Object.fromEntries(FIXTURE_REGIONS.map((region, index) => [region.regionId, square(index)]));

export const QUANTILE_RANGES = [
  { min: 1 * B, max: 1.5 * B, label: "Kelas 1" },
  { min: 1.5 * B, max: 2.5 * B, label: "Kelas 2" },
  { min: 2.5 * B, max: 3.5 * B, label: "Kelas 3" },
  { min: 3.5 * B, max: 250 * B, label: "Kelas 4" },
  { min: 250 * B, max: 1000 * B, label: "Kelas 5" }
];

export function makeChoropleth({ publicMode = false, empty = false }: { publicMode?: boolean; empty?: boolean } = {}): ChoroplethResponse {
  const features: ChoroplethFeature[] = empty
    ? []
    : FIXTURE_REGIONS.map((region, index) => ({
        type: "Feature",
        id: region.regionId,
        geometry: null,
        properties: {
          regionId: region.regionId,
          code: region.regionId,
          name: region.name,
          reported: true,
          centroid: [-6.25, 106.25 + index],
          classIndex: region.quantileClass,
          classLabel: `Kelas ${region.quantileClass + 1}`,
          ...(publicMode ? {} : { value: region.value, shareAmount: region.value * 0.1, netAmount: region.value * 0.9, isPublished: true })
        }
      }));
  return {
    type: "FeatureCollection",
    features,
    metadata: {
      period: "2025-08",
      level: 2,
      public: publicMode,
      totals: {
        reportedRegencies: empty ? 0 : FIXTURE_REGIONS.length,
        expectedRegencies: 514,
        ...(publicMode || empty ? {} : { unpublishedRegions: 2, gross: 1510 * B, share: 151 * B, net: 1359 * B })
      },
      legend: {
        method: "quantile",
        bins: empty || publicMode ? [] : QUANTILE_RANGES.map((range) => range.max),
        labels: empty ? [] : QUANTILE_RANGES.map((range) => range.label),
        ranges: empty ? [] : QUANTILE_RANGES.map((range) => (publicMode ? { label: range.label } : range))
      }
    }
  };
}
