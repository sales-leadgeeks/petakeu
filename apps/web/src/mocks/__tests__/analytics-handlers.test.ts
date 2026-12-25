import { beforeEach, describe, expect, it } from "vitest";
import { getResponse } from "msw";

import { handlers } from "../handlers";
import { mockAuthorization } from "../identity";
import { resetTargetsStore } from "../data/revenue";
import { getScenarioDataset } from "../data/scenarios";

import type { AnalyticsOverview } from "../../types/analytics";
import type { Forecast } from "../../types/forecast";
import type { ChoroplethResponse } from "../../types/geo";

const ORIGIN = window.location.origin;
const PERIOD = "2025-08";

const adminAuth = mockAuthorization({ sub: "admin-1", role: "admin" });

/** As an admin unless the headers say otherwise. */
async function call(path: string, init: RequestInit = {}) {
  const headers = { Authorization: adminAuth, ...(init.headers as Record<string, string> | undefined) };
  const response = await getResponse(handlers, new Request(`${ORIGIN}${path}`, { ...init, headers }));
  if (!response) throw new Error(`No MSW handler for ${path}`);
  return response;
}

type OverviewBody = { data: AnalyticsOverview };

describe("MSW analytics handlers", () => {
  beforeEach(() => {
    resetTargetsStore();
  });

  it.each(["/api/analytics/overview", "/api/v1/analytics/overview"])("serves %s", async (path) => {
    const response = await call(`${path}?period=${PERIOD}&from=${PERIOD}&to=${PERIOD}`);
    expect(response.status).toBe(200);
  });

  it("overview totals agree with the choropleth for the same period", async () => {
    const overview = (await (await call(`/api/analytics/overview?period=${PERIOD}&from=${PERIOD}&to=${PERIOD}&amountBasis=gross`)).json()) as OverviewBody;
    const choropleth = (await (await call(`/api/geo/choropleth?period=${PERIOD}`)).json()) as ChoroplethResponse;

    // Both are derived from the same scenario payments.
    const paymentTotal = getScenarioDataset("normal").payments.filter((record) => record.period === PERIOD).reduce((sum, record) => sum + record.amount, 0);
    expect(overview.data.kpis.nationalTotal).toBe(paymentTotal);

    // Every mapped region carries exactly the overview's actual for that region.
    const actualByRegion = new Map(overview.data.targetVsActual.regions.map((row) => [row.regionId, row.actual]));
    expect(choropleth.features.length).toBeGreaterThan(0);
    expect(choropleth.metadata.totals.gross).toBe(paymentTotal);
    for (const feature of choropleth.features) {
      expect(feature.properties.value).toBe(actualByRegion.get(feature.properties.regionId));
    }
  });

  it("returns a prior-year baseline, targets and per-province amounts the UI needs", async () => {
    const response = await call(`/api/v1/analytics/overview?period=${PERIOD}&from=${PERIOD}&to=${PERIOD}`);
    const body = (await response.json()) as OverviewBody;

    expect(body.data.comparison).toMatchObject({ mode: "yoy", previous: { from: "2024-08" } });
    expect(body.data.comparison.total.previous).toBeGreaterThan(0);
    expect(body.data.targetVsActual.regions.some((row) => (row.target ?? 0) > 0)).toBe(true);
    for (const province of body.data.crossProvinceComparison) {
      expect(province.shareAmount! + province.netAmount!).toBe(province.grossAmount);
    }
  });

  it("opens a province, compares, and projects with the server's rules", async () => {
    const get = async <T,>(path: string) => (await (await call(path)).json()) as T;
    const provinces = await get<ChoroplethResponse>(`/api/geo/choropleth?period=${PERIOD}&level=1&cmp=mom`);
    const jatim = provinces.features.find((feature) => feature.id === "prov-35")!.properties;
    const inside = await get<ChoroplethResponse>(`/api/geo/choropleth?period=${PERIOD}&parent=prov-35`);
    expect(inside.metadata).toMatchObject({ level: 2, parent: { id: "prov-35", name: "Jawa Timur" }, totals: { gross: jatim.value } });
    expect(jatim).toMatchObject({ reportedRegencies: inside.metadata.totals.reportedRegencies, comparison: { current: jatim.value } });
    expect((await call(`/api/geo/choropleth?period=${PERIOD}&parent=city-surabaya`)).status).toBe(404);
    const { data } = await get<{ data: Forecast }>(`/api/analytics/forecast?period=${PERIOD}`);
    for (const region of data.regions) expect(region.reason === null).toBe(region.projected !== null);
  });

  it("filters the overview by provinceIds", async () => {
    const body = (await (await call(`/api/analytics/overview?period=${PERIOD}&provinceIds=prov-35`)).json()) as OverviewBody;
    expect(body.data.crossProvinceComparison.map((row) => row.provinceId)).toEqual(["prov-35"]);
  });

  it("keeps missing, zero, unpublished and per-type figures apart in the partial scenario", async () => {
    const get = async <T,>(path: string) => (await (await call(path)).json()) as T;
    const map = await get<ChoroplethResponse>(`/api/geo/choropleth?period=${PERIOD}&scenario=partial`);
    const region = (body: ChoroplethResponse, id: string) => body.features.find((feature) => feature.id === id)!.properties;
    expect(region(map, "city-denpasar")).toMatchObject({ reported: false, classIndex: null, value: null });
    expect(region(map, "city-semarang")).toMatchObject({ reported: true, value: 0 });
    expect(region(map, "city-surabaya")).toMatchObject({ isPublished: false });
    expect(map.metadata.totals).toMatchObject({ reportedRegencies: 5, expectedRegencies: 6, unpublishedRegions: 1 });

    const pkb = await get<ChoroplethResponse>(`/api/geo/choropleth?period=${PERIOD}&scenario=partial&revenueTypes=pkb`);
    expect(pkb.metadata.totals).toMatchObject({ reportedRegencies: 1, gross: 12_000_000 });

    const visitor = await get<ChoroplethResponse>(`/api/geo/choropleth?period=${PERIOD}&scenario=partial&public=1`);
    expect(region(visitor, "city-surabaya").reported).toBe(false);
    expect(JSON.stringify(visitor.metadata.totals)).not.toContain("gross");
  });

  it("upserts targets via POST and lists them via GET", async () => {
    const seeded = (await (await call(`/api/analytics/targets?regionId=city-bandung&period=${PERIOD}`)).json()) as {
      data: Array<{ target: number }>;
    };
    expect(seeded.data).toHaveLength(1);

    const created = await call("/api/v1/analytics/targets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ regionId: "city-bandung", period: PERIOD, target: 123_000_000 })
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { data: { regionId: string; period: string; target: number; id: string } };
    expect(createdBody.data).toMatchObject({ regionId: "city-bandung", period: PERIOD, target: 123_000_000 });

    const listed = (await (await call(`/api/analytics/targets?regionId=city-bandung&period=${PERIOD}`)).json()) as {
      data: Array<{ id: string; target: number }>;
    };
    expect(listed.data).toEqual([expect.objectContaining({ id: createdBody.data.id, target: 123_000_000 })]);

    const invalid = await call("/api/analytics/targets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ regionId: "city-bandung", period: "2025-13", target: -1 })
    });
    expect(invalid.status).toBe(400);
  });

  it("a saved target shows up in the overview's targetVsActual (Targets page -> /analytics)", async () => {
    const created = await call("/api/analytics/targets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ regionId: "city-bandung", period: PERIOD, target: 456_000_000 })
    });
    expect(created.status).toBe(201);

    const body = (await (await call(`/api/analytics/overview?period=${PERIOD}&from=${PERIOD}&to=${PERIOD}`)).json()) as OverviewBody;
    const row = body.data.targetVsActual.regions.find((item) => item.regionId === "city-bandung");
    expect(row?.target).toBe(456_000_000);
  });

  it("rejects a target for a locked period with the Indonesian 409, and a viewer with 403", async () => {
    const lockPeriod = "2025-07";
    const locked = await call(`/api/approvals/periods/${lockPeriod}/lock`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(locked.status).toBe(200);
    try {
      const response = await call("/api/v1/analytics/targets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regionId: "city-bandung", period: lockPeriod, target: 1 })
      });
      expect(response.status).toBe(409);
      const payload = (await response.json()) as { error: string; details: { lockedPeriods: string[] } };
      expect(payload.error).toMatch(/^Periode 2025-07 telah dikunci oleh admin/);
      expect(payload.details.lockedPeriods).toEqual([lockPeriod]);
    } finally {
      await call(`/api/approvals/periods/${lockPeriod}/unlock`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    }

    const viewerAuth = mockAuthorization({ sub: "viewer-1", role: "viewer" });
    const forbidden = await call("/api/analytics/targets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: viewerAuth },
      body: JSON.stringify({ regionId: "city-bandung", period: PERIOD, target: 1 })
    });
    expect(forbidden.status).toBe(403);
  });

  it.each(["/api/alerts", "/api/v1/alerts"])("serves %s to viewers with the seeded red alert", async (path) => {
    const viewerAuth = mockAuthorization({ sub: "viewer-1", role: "viewer" });
    const response = await call(`${path}?status=open`, { headers: { Authorization: viewerAuth } });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: Array<{ category: string; read: boolean }>; meta: { counts: { open: number } } };
    expect(body.data.map((item) => [item.category, item.read])).toEqual([["red", false], ["orange", false]]);
    expect(body.meta.counts.open).toBe(2);
    expect((await call(path, { headers: { Authorization: mockAuthorization({ sub: "anon", role: "public" }) } })).status).toBe(401);
  });
});
