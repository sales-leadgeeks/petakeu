import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildChoropleth, listPeriods } from "./geo-service";

const { query, cacheCalls } = vi.hoisted(() => ({
  query: vi.fn(),
  cacheCalls: [] as Array<{ key: string; options: { keyPrefix?: string; ttl?: number } | undefined }>,
}));

vi.mock("../db/postgres", () => ({
  getPgPool: () => ({ query }),
}));

vi.mock("../db/redis", () => ({
  getCached: vi.fn(
    (key: string, fetchFn: () => Promise<unknown>, options?: { keyPrefix?: string; ttl?: number }) => {
      cacheCalls.push({ key, options });
      return fetchFn();
    }
  ),
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));

const row = (id: string, gross: string | null) => ({
  id, code: id, name: `Wilayah ${id}`, geometry: { type: "MultiPolygon", coordinates: [] }, centroid: { coordinates: [110, -7] },
  gross, share: gross && String(Number(gross) * 0.15), net: gross && String(Number(gross) * 0.85), is_published: gross === null ? null : true,
  reported: gross === null ? 0 : 1, expected: 1
});
const mockRows = [row("3301", "5000000"), row("3302", "10000000"), row("3303", null)];

beforeEach(() => {
  query.mockReset();
  cacheCalls.length = 0;
});

describe("buildChoropleth", () => {
  beforeEach(() => {
    query.mockResolvedValue({ rows: mockRows });
  });

  it("returns the figures with a quantile legend", async () => {
    const result = await buildChoropleth("2026-08");
    expect(result.metadata.legend.ranges).toHaveLength(5);
    expect(result.metadata.legend.ranges[0]).toMatchObject({ min: 5_000_000, label: "Kelas 1" });
    expect(result.features.map((feature) => [feature.properties.value, feature.properties.classIndex])).toEqual([[5_000_000, 0], [10_000_000, 4], [null, null]]);
    expect(result.metadata.totals).toEqual({ reportedRegencies: 2, expectedRegencies: 3, unpublishedRegions: 0, gross: 15_000_000, share: 2_250_000, net: 12_750_000 });
  });

  it("leaves every rupiah figure out in public mode", async () => {
    const result = await buildChoropleth("2026-08", { publicMode: true });
    for (const feature of result.features) {
      expect(Object.keys(feature.properties).sort()).toEqual(["centroid", "classIndex", "classLabel", "code", "name", "regionId", "reported"]);
    }
    expect(result.metadata.legend).toMatchObject({ bins: [], ranges: Array.from({ length: 5 }, (_, index) => ({ label: `Kelas ${index + 1}` })) });
    expect(result.metadata.totals).toEqual({ reportedRegencies: 2, expectedRegencies: 3 });
    expect(JSON.stringify(result.metadata)).not.toMatch(/\d{5,}/);
  });

  it("caches public, filtered and full answers apart", async () => {
    await buildChoropleth("2026-08");
    await buildChoropleth("2026-08", { publicMode: true });
    await buildChoropleth("2026-08", { filter: { publishedOnly: true } });
    await buildChoropleth("2026-08", { filter: { revenueTypes: ["pkb"] } });
    await buildChoropleth("2026-08", { level: 1 });
    await buildChoropleth("2026-08", { filter: { regionIds: ["a"] } });
    expect(new Set(cacheCalls.map((call) => call.key)).size).toBe(6);
    expect(cacheCalls.every((call) => call.key.startsWith("choropleth:") && call.options?.keyPrefix === "petakeu:geo")).toBe(true);
  });
});

describe("listPeriods", () => {
  it("returns distinct months newest first as returned by the database", async () => {
    query.mockResolvedValueOnce({ rows: [{ period: "2026-09" }, { period: "2026-08" }] });

    await expect(listPeriods()).resolves.toEqual(["2026-09", "2026-08"]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0][0])).toMatch(/mv_payments_with_cut/);
    expect(String(query.mock.calls[0][0])).toMatch(/ORDER BY period DESC/);
  });

  it("returns an empty list when there is no data", async () => {
    query.mockResolvedValueOnce({ rows: [] });

    await expect(listPeriods()).resolves.toEqual([]);
  });

  it("caches under the geo choropleth prefix so upload invalidation clears it", async () => {
    query.mockResolvedValueOnce({ rows: [] });

    await listPeriods();
    expect(cacheCalls).toHaveLength(1);
    expect(cacheCalls[0].key).toBe("choropleth:periods:confirmed");
    expect(cacheCalls[0].options?.keyPrefix).toBe("petakeu:geo");
  });
});
