import { beforeEach, describe, expect, it, vi } from "vitest";

import { listRecentAlerts } from "./defisitwatch-service";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("../db/postgres", () => ({ getPgPool: () => ({ query }) }));
vi.mock("../db/redis", () => ({ getCached: vi.fn(), invalidateCaches: vi.fn() }));

beforeEach(() => {
  query.mockReset();
});

describe("listRecentAlerts", () => {
  it("maps alert events newest first with YYYY-MM periods and numeric IRF", async () => {
    query.mockResolvedValueOnce({
      rows: [
        {
          id: "e-1",
          region_id: "r-1",
          region_name: "Kab. Contoh",
          period: "2026-08",
          category: "red",
          irf: "60.00",
          reasons: ["Setoran turun >50% dibanding rata-rata"],
          created_at: new Date("2026-09-01T03:00:00.000Z")
        }
      ]
    });

    const since = new Date("2026-08-31T00:00:00.000Z");
    const data = await listRecentAlerts({ since, limit: 10 });

    expect(data).toEqual([
      {
        id: "e-1",
        regionId: "r-1",
        regionName: "Kab. Contoh",
        period: "2026-08",
        category: "red",
        irf: 60,
        reasons: ["Setoran turun >50% dibanding rata-rata"],
        createdAt: "2026-09-01T03:00:00.000Z"
      }
    ]);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("FROM fiscal_alert_events e");
    expect(sql).toContain("ORDER BY e.created_at DESC");
    expect(params).toEqual([since.toISOString(), 10, null]);
  });

  it("defaults to no since filter and limit 50, clamping the limit to 200", async () => {
    query.mockResolvedValue({ rows: [] });
    await listRecentAlerts();
    expect(query.mock.calls[0]?.[1]).toEqual([null, 50, null]);
    await listRecentAlerts({ limit: 5000 });
    expect(query.mock.calls[1]?.[1]).toEqual([null, 200, null]);
  });
});
