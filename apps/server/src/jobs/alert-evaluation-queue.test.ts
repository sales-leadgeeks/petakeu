import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { alertEvaluationJobId, alertEvaluationRerunJobId, enqueueAlertEvaluation } from "./alert-evaluation-queue";
import { latestAlertPeriod, runMvRefreshTick } from "./mv-refresh-cron";

/** What an evaluation finds and does is tested against the database in alert-inbox.integration.test.ts. */
const PERIOD = "2026-08";
const state = vi.hoisted(() => ({ mvLatestPeriod: null as string | null }));
const mocks = vi.hoisted(() => ({ query: vi.fn(), queueAdd: vi.fn(), queueGetJob: vi.fn(), queueCtor: vi.fn(), recordMvRefresh: vi.fn() }));

vi.mock("../db/postgres", () => ({ getPgPool: () => ({ query: mocks.query }) }));
vi.mock("../db/redis", () => ({ invalidateCaches: vi.fn().mockResolvedValue(undefined), getCached: vi.fn() }));
vi.mock("../services/freshness-service", () => ({ recordMvRefresh: mocks.recordMvRefresh }));
vi.mock("bullmq", () => ({
  Queue: class {
    add = mocks.queueAdd;
    getJob = mocks.queueGetJob;
    constructor(name: string, options: unknown) {
      mocks.queueCtor(name, options);
    }
  },
  Worker: class {}
}));

beforeEach(() => {
  for (const mock of [mocks.query, mocks.queueAdd, mocks.queueGetJob, mocks.recordMvRefresh]) mock.mockReset();
  mocks.queueAdd.mockResolvedValue(undefined);
  mocks.query.mockImplementation(async (sql: string) => (sql.includes("MAX(period)") ? { rows: [{ period: state.mvLatestPeriod }] } : { rows: [] }));
});

describe("alert evaluation queue", () => {
  it("(g) enqueues with jobId 'alert-eval-<period>' that contains no ':'", async () => {
    await enqueueAlertEvaluation(PERIOD);

    expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
    const [name, data, options] = mocks.queueAdd.mock.calls[0] as [string, { period: string }, { jobId: string; removeOnComplete: boolean; removeOnFail: boolean }];
    expect(name).toBe("evaluate");
    expect(data).toEqual({ period: PERIOD });
    expect(options.jobId).toBe("alert-eval-2026-08");
    expect(options.jobId).not.toContain(":");
    expect(alertEvaluationJobId(PERIOD)).not.toContain(":");
    expect(options).toMatchObject({ removeOnComplete: true, removeOnFail: true });
    expect(mocks.queueCtor).toHaveBeenCalledWith("alert-evaluation", expect.anything());
  });

  it("(g2) no existing job -> the base id; the lookup uses the base id", async () => {
    mocks.queueGetJob.mockResolvedValueOnce(undefined);

    await enqueueAlertEvaluation(PERIOD);

    expect(mocks.queueGetJob).toHaveBeenCalledWith("alert-eval-2026-08");
    expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
    expect((mocks.queueAdd.mock.calls[0] as [string, unknown, { jobId: string }])[2].jobId).toBe("alert-eval-2026-08");
  });

  it("(g3) a waiting base job -> still the base id, so triggers keep collapsing", async () => {
    mocks.queueGetJob.mockResolvedValueOnce({ getState: vi.fn().mockResolvedValue("waiting") });

    await enqueueAlertEvaluation(PERIOD);

    expect((mocks.queueAdd.mock.calls[0] as [string, unknown, { jobId: string }])[2].jobId).toBe("alert-eval-2026-08");
  });

  it("(g4) an ACTIVE base job -> a follow-up 'alert-eval-<period>-rerun' job, with no ':' in the id", async () => {
    mocks.queueGetJob.mockResolvedValueOnce({ getState: vi.fn().mockResolvedValue("active") });

    await enqueueAlertEvaluation(PERIOD);

    expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
    const [name, data, options] = mocks.queueAdd.mock.calls[0] as [string, { period: string }, { jobId: string; removeOnComplete: boolean; removeOnFail: boolean }];
    expect(name).toBe("evaluate");
    expect(data).toEqual({ period: PERIOD });
    expect(options.jobId).toBe("alert-eval-2026-08-rerun");
    expect(options.jobId).not.toContain(":");
    expect(alertEvaluationRerunJobId(PERIOD)).toBe("alert-eval-2026-08-rerun");
    expect(options).toMatchObject({ removeOnComplete: true, removeOnFail: true });
  });

  it("(g5) a failing job lookup falls back to the base id instead of failing the enqueue", async () => {
    mocks.queueGetJob.mockRejectedValueOnce(new Error("redis hiccup"));

    await expect(enqueueAlertEvaluation(PERIOD)).resolves.toBeUndefined();

    expect((mocks.queueAdd.mock.calls[0] as [string, unknown, { jobId: string }])[2].jobId).toBe("alert-eval-2026-08");
  });

  it("rejects malformed periods before touching Redis", async () => {
    await expect(enqueueAlertEvaluation("2026-8")).rejects.toThrow();
    expect(mocks.queueAdd).not.toHaveBeenCalled();
  });
});

describe("MV refresh cron trigger", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("(j) caps the alert period at the current month when the MV contains a future month", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 7, 15, 12, 0, 0)); // 15 Aug 2026 local
    state.mvLatestPeriod = "2026-11";

    await expect(latestAlertPeriod()).resolves.toBe("2026-08");
    const periodSql = mocks.query.mock.calls.find(([sql]) => String(sql).includes("MAX(period)"))?.[0] as string;
    expect(periodSql).toContain("LEAST(MAX(period), date_trunc('month', NOW() AT TIME ZONE 'Asia/Jakarta')::date)");

    await runMvRefreshTick();
    expect(mocks.queueAdd).toHaveBeenCalledWith("evaluate", { period: "2026-08" }, expect.objectContaining({ jobId: "alert-eval-2026-08" }));
  });

  it("enqueues after a successful refresh, and a failing enqueue never throws out of the cron", async () => {
    state.mvLatestPeriod = "2025-03";
    mocks.queueAdd.mockRejectedValueOnce(new Error("connect ECONNREFUSED 127.0.0.1:6379"));

    await expect(runMvRefreshTick()).resolves.toBeUndefined();
    expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
    expect(mocks.recordMvRefresh).toHaveBeenCalledTimes(1);
  });

  it("has nothing to evaluate before the first figures are saved", async () => {
    state.mvLatestPeriod = null;
    await expect(latestAlertPeriod()).resolves.toBeNull();
    await runMvRefreshTick();
    expect(mocks.queueAdd).not.toHaveBeenCalled();
    expect(mocks.recordMvRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not enqueue when the refresh throws", async () => {
    mocks.query.mockImplementationOnce(async () => {
      throw new Error("refresh failed");
    });

    await runMvRefreshTick();
    expect(mocks.queueAdd).not.toHaveBeenCalled();
    // A failed refresh must not stamp freshness either: "data as of" would claim a refresh that never happened.
    expect(mocks.recordMvRefresh).not.toHaveBeenCalled();
  });
});
