import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startMvRefreshCron } from "../jobs/mv-refresh-cron";

import { getFreshness, MV_REFRESHED_AT_KEY, recordMvRefresh } from "./freshness-service";

const { query, redisGet, redisSet, scheduled } = vi.hoisted(() => ({
  query: vi.fn(),
  redisGet: vi.fn(),
  redisSet: vi.fn(),
  scheduled: [] as Array<() => Promise<void>>,
}));

vi.mock("../db/postgres", () => ({
  getPgPool: () => ({ query }),
}));

vi.mock("../db/redis", () => ({
  getRedisClient: () => ({ get: redisGet, set: redisSet }),
  getCached: vi.fn(),
  invalidateCaches: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("node-cron", () => ({
  schedule: (_expression: string, task: () => Promise<void>) => {
    scheduled.push(task);
  },
}));


function mockDb(confirm: { id: string; confirmed_at: Date | null } | null, latestPayment: Date | null) {
  query.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM uploads")) return { rows: confirm ? [confirm] : [] };
    if (sql.includes("FROM payments")) return { rows: [{ latest: latestPayment }] };
    throw new Error(`unexpected query: ${sql}`);
  });
}

beforeEach(() => {
  query.mockReset();
  redisGet.mockReset();
  redisSet.mockReset();
  redisGet.mockResolvedValue(null);
  redisSet.mockResolvedValue("OK");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("getFreshness", () => {
  it("returns nulls when nothing was ever uploaded or refreshed", async () => {
    mockDb(null, null);

    await expect(getFreshness()).resolves.toEqual({ dataAsOf: null, mvRefreshedAt: null, lastUploadId: null });
  });

  it("uses the confirm when it is the newest change and reports its upload id", async () => {
    mockDb({ id: "upload-1", confirmed_at: new Date("2026-09-02T10:00:00Z") }, new Date("2026-09-01T08:00:00Z"));

    const result = await getFreshness();

    expect(result.dataAsOf).toBe("2026-09-02T10:00:00.000Z");
    expect(result.lastUploadId).toBe("upload-1");
  });

  it("uses the latest payment write when it is newer than any confirm (worker direct persist)", async () => {
    mockDb({ id: "upload-1", confirmed_at: new Date("2026-09-01T08:00:00Z") }, new Date("2026-09-03T12:30:00Z"));

    const result = await getFreshness();

    expect(result.dataAsOf).toBe("2026-09-03T12:30:00.000Z");
    expect(result.lastUploadId).toBeNull();
  });

  it("treats a confirm and payment write in the same transaction as the confirm", async () => {
    const sameInstant = new Date("2026-09-04T09:15:00Z");
    mockDb({ id: "upload-2", confirmed_at: sameInstant }, sameInstant);

    const result = await getFreshness();

    expect(result.dataAsOf).toBe(sameInstant.toISOString());
    expect(result.lastUploadId).toBe("upload-2");
  });

  it("falls back to payments when no upload was ever confirmed (seeded data)", async () => {
    mockDb(null, new Date("2026-08-31T23:59:00Z"));

    const result = await getFreshness();

    expect(result).toEqual({ dataAsOf: "2026-08-31T23:59:00.000Z", mvRefreshedAt: null, lastUploadId: null });
  });

  it("reads the MV refresh stamp from Redis", async () => {
    mockDb(null, null);
    redisGet.mockResolvedValue("2026-09-05T07:45:00.000Z");

    const result = await getFreshness();

    expect(redisGet).toHaveBeenCalledWith(MV_REFRESHED_AT_KEY);
    expect(result.mvRefreshedAt).toBe("2026-09-05T07:45:00.000Z");
  });

  it("returns a null MV stamp when Redis is down instead of failing", async () => {
    mockDb({ id: "upload-1", confirmed_at: new Date("2026-09-02T10:00:00Z") }, null);
    redisGet.mockRejectedValue(new Error("ECONNREFUSED"));

    const result = await getFreshness();

    expect(result.mvRefreshedAt).toBeNull();
    expect(result.dataAsOf).toBe("2026-09-02T10:00:00.000Z");
  });

  it("returns a null MV stamp when Redis hangs", async () => {
    vi.useFakeTimers();
    mockDb(null, null);
    redisGet.mockReturnValue(new Promise(() => undefined));

    const pending = getFreshness();
    await vi.advanceTimersByTimeAsync(1500);

    await expect(pending).resolves.toMatchObject({ mvRefreshedAt: null });
  });
});

describe("recordMvRefresh", () => {
  it("writes an ISO timestamp under the meta key", async () => {
    await recordMvRefresh(new Date("2026-09-05T07:45:00Z"));

    expect(redisSet).toHaveBeenCalledWith(MV_REFRESHED_AT_KEY, "2026-09-05T07:45:00.000Z");
  });

  it("swallows Redis errors", async () => {
    redisSet.mockRejectedValue(new Error("ECONNREFUSED"));

    await expect(recordMvRefresh()).resolves.toBeUndefined();
  });
});

describe("MV refresh cron stamp", () => {
  it("stamps only after a refresh that did not throw", async () => {
    scheduled.length = 0;
    startMvRefreshCron();
    const task = scheduled[0];
    expect(task).toBeDefined();

    query.mockRejectedValueOnce(new Error("refresh failed"));
    await task();
    expect(redisSet).not.toHaveBeenCalled();

    query.mockResolvedValueOnce({ rows: [] });
    await task();
    expect(redisSet).toHaveBeenCalledTimes(1);
    expect(redisSet).toHaveBeenCalledWith(MV_REFRESHED_AT_KEY, expect.any(String));
  });
});
