import { formatPeriod } from "../../components/analytics/analytics-utils";

import { buildBoundaries, buildChoropleth, parseFilter } from "./revenue";
import { getScenarioDataset } from "./scenarios";

import type { PrintableReport, ReportRegionRow } from "../../types/printable-report";

/** The figures of the example data as a report, for the preview of templates and the print page. */
export function mockPrintableReport(): PrintableReport {
  const dataset = getScenarioDataset("normal");
  const period = dataset.defaultPeriod;
  const choropleth = buildChoropleth(dataset, period, parseFilter(new URLSearchParams()), false);
  const boundaries = buildBoundaries(2);
  const features = choropleth.features.map((feature) => ({ ...feature, geometry: boundaries[feature.id] }));
  const ringsOf = (geometry: GeoJSON.Geometry | null | undefined) => (geometry?.type === "Polygon" ? geometry.coordinates : geometry?.type === "MultiPolygon" ? geometry.coordinates.flat() : []);
  const points = features.flatMap(({ geometry }) => ringsOf(geometry).flat());
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => -y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const regions = features.map(({ properties }): ReportRegionRow => ({
    regionId: properties.regionId, regionCode: properties.code, regionName: properties.name, provinceId: "contoh", provinceName: "Contoh", reportedMonths: properties.value == null ? 0 : 1,
    actual: properties.value ?? null, averageMonthly: properties.value ?? null, surplus: null, deficit: null, gross: properties.value ?? null, share: properties.shareAmount ?? null,
    net: properties.netAmount ?? null, target: null, targetedGross: null, achievementPercentage: null, variance: null, previousActual: null, growthPercentage: null
  }));
  const sum = (field: "gross" | "share" | "net") => {
    const known = regions.flatMap((region) => region[field] ?? []);
    return known.length > 0 ? known.reduce((total, value) => total + value, 0) : null;
  };
  const totals = { gross: sum("gross"), share: sum("share"), net: sum("net"), target: null, achievementPercentage: null };
  const missing = regions.filter((region) => region.gross === null).map(({ regionName, provinceName }) => ({ regionName, provinceName, spans: [formatPeriod(period)], count: 1 }));
  return {
    layout: { title: "Laporan Penerimaan Daerah", letterhead: null, sections: [{ kind: "summary", title: "Ringkasan" }, { kind: "map", title: "Peta Penerimaan" }], footer: "", signature: null },
    query: { from: period, to: period, amountBasis: "gross", rankingCriterion: "total", limited: false },
    totals, regions,
    ranking: regions.flatMap((region) => (region.gross === null ? [] : [{ ...region, rankingValue: region.gross }])).sort((a, b) => b.rankingValue - a.rankingValue).slice(0, 10).map((region, index) => ({ ...region, rank: index + 1 })),
    unranked: missing.length,
    months: [{ period, gross: totals.gross, share: totals.share, net: totals.net, target: null, reported: regions.length - missing.length, expected: regions.length }],
    missing, received: regions.length - missing.length, expected: regions.length,
    map: {
      viewBox: [x, y, Math.max(...xs) - x, Math.max(...ys) - y],
      regions: features.map(({ geometry, properties }) => ({ id: properties.regionId, name: properties.name, path: ringsOf(geometry).map((ring) => `M${ring.map(([lon, lat]) => `${lon} ${-lat}`).join("L")}Z`).join(""), classIndex: properties.classIndex })),
      provinces: [],
      classes: choropleth.metadata.legend.ranges.map((range) => ({ min: range.min ?? 0, max: range.max ?? 0 }))
    },
    madeAt: new Date().toISOString()
  };
}
