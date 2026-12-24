import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { alertEvaluationJobId, alertEvaluationRerunJobId, enqueueAlertEvaluation } from "../jobs/alert-evaluation-queue";
import { latestAlertPeriod, runMvRefreshTick } from "../jobs/mv-refresh-cron";

import { evaluateIrfAndSendAlerts, isEmailConfigured } from "./alert-service";

import type { WatchlistItem } from "./defisitwatch-service";

/**
 * In-memory stand-in for the handful of SQL statements the alert evaluator,
 * the alert queue and the MV-refresh cron issue. It honours the unique
 * (region_id, period, category) key and the `channels` delivery marks so the
 * idempotency and pending/re-send behaviour can be asserted end to end.
 */
interface EventRow {
  id: string;
  regionId: string;
  period: string;
  category: "red" | "orange";
  irf: number;
  reasons: string[];
  channels: string[];
}

const state = vi.hoisted(() => ({
  events: [] as Array<{
    id: string;
    regionId: string;
    period: string;
    category: "red" | "orange";
    irf: number;
    reasons: string[];
    channels: string[];
  }>,
  reported: [] as string[],
  expected: 0,
  mvLatestPeriod: null as string | null,
  watchlist: [] as unknown[],
  sequence: 0
}));

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  sendMail: vi.fn(),
  close: vi.fn(),
  createTransport: vi.fn(),
  getWatchlist: vi.fn(),
  queueAdd: vi.fn(),
  queueGetJob: vi.fn(),
  queueCtor: vi.fn(),
  recordMvRefresh: vi.fn()
}));

const REGION_NAMES: Record<string, string> = {
  "r-red": "Kab. Merahsari",
  "r-orange": "Kota Oranyejaya",
  "r-green": "Kab. Hijauasri",
  "r-silent": "Kab. Belumlapor"
};

function handleQuery(sql: string, params: unknown[] = []) {
  const text = sql.replace(/\s+/g, " ");
  if (text.includes("refresh_mv_payments_with_cut")) return { rows: [] };
  if (text.includes("to_char(LEAST(MAX(period)")) return { rows: [{ period: state.mvLatestPeriod }] };
  if (text.startsWith("INSERT INTO fiscal_alert_events")) {
    const [period, regionIds, categories, irfs, reasons] = params as [string, string[], string[], number[], string[]];
    const inserted: Array<{ id: string }> = [];
    regionIds.forEach((regionId, index) => {
      const category = categories[index] as EventRow["category"];
      if (state.events.some((row) => row.regionId === regionId && row.period === period && row.category === category)) return;
      state.sequence += 1;
      const row: EventRow = {
        id: `00000000-0000-0000-0000-${String(state.sequence).padStart(12, "0")}`,
        regionId,
        period,
        category,
        irf: irfs[index],
        reasons: JSON.parse(reasons[index]) as string[],
        channels: []
      };
      state.events.push(row);
      inserted.push({ id: row.id });
    });
    return { rows: inserted };
  }
  if (text.includes("FROM fiscal_alert_events e") && text.includes("= ANY(e.channels)")) {
    const [period, channel] = params as [string, string];
    return {
      rows: state.events
        .filter((row) => row.period === period && !row.channels.includes(channel))
        .map((row) => ({
          id: row.id,
          region_id: row.regionId,
          region_name: REGION_NAMES[row.regionId] ?? row.regionId,
          category: row.category,
          irf: String(row.irf),
          reasons: row.reasons
        }))
    };
  }
  if (text.startsWith("UPDATE fiscal_alert_events")) {
    const [ids, channel] = params as [string[], string];
    for (const row of state.events) {
      if (ids.includes(row.id) && !row.channels.includes(channel)) row.channels.push(channel);
    }
    return { rows: [] };
  }
  throw new Error(`unexpected query: ${text}`);
}

vi.mock("../db/postgres", () => ({ getPgPool: () => ({ query: mocks.query }) }));
vi.mock("nodemailer", () => ({ createTransport: mocks.createTransport }));
vi.mock("./defisitwatch-service", () => ({
  defisitwatchService: { getWatchlist: mocks.getWatchlist },
  invalidateDefisitwatchCache: vi.fn().mockResolvedValue(undefined)
}));
vi.mock("bullmq", () => ({
  Queue: class {
    constructor(name: string, options: unknown) {
      mocks.queueCtor(name, options);
    }
    add(...args: unknown[]) {
      return mocks.queueAdd(...args);
    }
    getJob(...args: unknown[]) {
      return mocks.queueGetJob(...args);
    }
  },
  Worker: class {
    on() {
      return this;
    }
    close() {
      return Promise.resolve();
    }
  }
}));
// mv-refresh-cron dependencies (no Redis, no cron scheduling in tests).
vi.mock("node-cron", () => ({ schedule: vi.fn() }));
vi.mock("./geo-service", () => ({ invalidateChoroplethCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./region-service", () => ({ invalidateRegionCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./fiscal-service", () => ({ invalidateFiscalCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./rankfin-service", () => ({ invalidateRankfinCache: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./freshness-service", () => ({ recordMvRefresh: mocks.recordMvRefresh }));


const PERIOD = "2026-08";
const SMTP_ENV = {
  SMTP_HOST: "smtp.example.test",
  SMTP_USER: "alerts",
  SMTP_PASS: "secret",
  EMAIL_TO: "pimpinan@example.test"
};
const ENV_KEYS = ["ALERTS_ENABLED", "ALERTS_MIN_COVERAGE", "SMTP_HOST", "SMTP_USER", "SMTP_PASS", "EMAIL_TO", "WHATSAPP_ENABLED", "WHATSAPP_API_KEY"];
const savedEnv: Record<string, string | undefined> = {};

function watchItem(regionId: string, irf: number, category: WatchlistItem["category"], topReason: string): WatchlistItem {
  return { regionId, regionName: REGION_NAMES[regionId] ?? regionId, irf, category, topReason };
}

const DEFAULT_WATCHLIST: WatchlistItem[] = [
  watchItem("r-silent", 60, "red", "Tidak ada setoran pada periode ini"),
  watchItem("r-red", 60, "red", "Setoran turun >50% dibanding rata-rata"),
  watchItem("r-orange", 40, "orange", "Setoran turun >20% dibanding rata-rata"),
  watchItem("r-green", 0, "green", "Normal")
];

function eventsFor(regionId: string) {
  return state.events.filter((row) => row.regionId === regionId);
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, SMTP_ENV);
  state.events = [];
  state.sequence = 0;
  // Four of five regions reported (coverage 0.8, just enough); r-silent did not.
  state.reported = ["r-red", "r-orange", "r-green", "r-green-2"];
  state.expected = 5;
  state.mvLatestPeriod = PERIOD;
  state.watchlist = DEFAULT_WATCHLIST;
  mocks.query.mockReset().mockImplementation(async (sql: string, params?: unknown[]) => handleQuery(sql, params));
  // The real watchlist lists every region; those without a report come as "unreported".
  mocks.getWatchlist.mockReset().mockImplementation(async () => {
    const scored = (state.watchlist as WatchlistItem[]).map((item) =>
      state.reported.includes(item.regionId) ? item : { ...item, irf: null, category: "unreported" }
    );
    const listed = new Set(scored.map((item) => item.regionId));
    const others = state.reported.filter((id) => !listed.has(id)).map((id) => ({ regionId: id, regionName: id, irf: 0, category: "green", topReason: "Normal" }));
    const silent = Array.from({ length: Math.max(0, state.expected - scored.length - others.length) }, (_, index) => ({
      regionId: `silent-${index}`, regionName: "-", irf: null, category: "unreported", topReason: "Belum lapor pada periode ini"
    }));
    return [...scored, ...others, ...silent];
  });
  mocks.sendMail.mockReset().mockResolvedValue({ messageId: "m-1" });
  mocks.close.mockReset();
  mocks.createTransport.mockReset().mockImplementation(() => ({ sendMail: mocks.sendMail, close: mocks.close }));
  mocks.queueAdd.mockReset().mockResolvedValue({ id: "job" });
  mocks.queueGetJob.mockReset().mockResolvedValue(undefined);
  mocks.recordMvRefresh.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe("evaluateIrfAndSendAlerts", () => {
  it("(a) first run inserts red + orange rows, sends ONE digest with both regions, then marks channels", async () => {
    const result = await evaluateIrfAndSendAlerts(PERIOD);

    expect(result).toMatchObject({ evaluated: 2, created: 2, pending: 0, sent: true });
    expect(state.events.map((row) => [row.regionId, row.category])).toEqual([
      ["r-red", "red"],
      ["r-orange", "orange"]
    ]);
    expect(eventsFor("r-red")[0]?.reasons).toEqual(["Setoran turun >50% dibanding rata-rata"]);

    expect(mocks.createTransport).toHaveBeenCalledTimes(1);
    expect(mocks.sendMail).toHaveBeenCalledTimes(1);
    const mail = mocks.sendMail.mock.calls[0]?.[0] as { to: string; subject: string; html: string };
    expect(mail.to).toBe(SMTP_ENV.EMAIL_TO);
    expect(mail.subject).toBe("Petakeu - Ringkasan Risiko Fiskal 2026-08: 1 Merah, 1 Oranye");
    expect(mail.html).toContain("Kab. Merahsari");
    expect(mail.html).toContain("Kota Oranyejaya");
    expect(mocks.close).toHaveBeenCalledTimes(1);

    expect(state.events.every((row) => row.channels.includes("email"))).toBe(true);
    // The UPDATE that marks delivery runs only after sendMail resolved.
    const updateOrder = mocks.query.mock.invocationCallOrder[
      mocks.query.mock.calls.findIndex(([sql]) => String(sql).trim().startsWith("UPDATE fiscal_alert_events"))
    ];
    expect(updateOrder).toBeGreaterThan(mocks.sendMail.mock.invocationCallOrder[0]);
  });

  it("(b) a second run with the same watchlist inserts nothing and sends nothing", async () => {
    await evaluateIrfAndSendAlerts(PERIOD);
    mocks.sendMail.mockClear();
    mocks.createTransport.mockClear();

    const second = await evaluateIrfAndSendAlerts(PERIOD);

    expect(second).toMatchObject({ evaluated: 2, created: 0, pending: 0, sent: false });
    expect(state.events).toHaveLength(2);
    expect(mocks.sendMail).not.toHaveBeenCalled();
    expect(mocks.createTransport).not.toHaveBeenCalled();
  });

  it("(c) a watchlist region that did not report for the period is never inserted", async () => {
    await evaluateIrfAndSendAlerts(PERIOD);

    expect(eventsFor("r-silent")).toHaveLength(0);
    expect(eventsFor("r-green")).toHaveLength(0);
    const insert = mocks.query.mock.calls.find(([sql]) => String(sql).trim().startsWith("INSERT INTO fiscal_alert_events"));
    expect((insert?.[1] as unknown[])[1]).toEqual(["r-red", "r-orange"]);
    const mail = mocks.sendMail.mock.calls[0]?.[0] as { html: string };
    expect(mail.html).not.toContain("Kab. Belumlapor");
  });

  it("(d) coverage 0.6 below the 0.8 threshold -> no inserts, no send, skipped: 'coverage'", async () => {
    state.watchlist = [];
    state.reported = ["r-1", "r-2", "r-3"];
    state.expected = 5;

    const result = await evaluateIrfAndSendAlerts(PERIOD);

    expect(result).toEqual({ evaluated: 0, created: 0, pending: 0, sent: false, skipped: "coverage", reported: 3, expected: 5 });
    expect(state.events).toHaveLength(0);
    expect(mocks.sendMail).not.toHaveBeenCalled();
    expect(mocks.query.mock.calls.some(([sql]) => String(sql).includes("INSERT"))).toBe(false);
  });

  it("honours ALERTS_MIN_COVERAGE", async () => {
    state.reported = ["r-red", "r-orange", "r-green"];
    state.expected = 5;
    process.env.ALERTS_MIN_COVERAGE = "0.5";

    const result = await evaluateIrfAndSendAlerts(PERIOD);
    expect(result.skipped).toBeUndefined();
    expect(result.created).toBe(2);
  });

  it.each([
    ["SMTP_HOST"],
    ["SMTP_USER"],
    ["SMTP_PASS"],
    ["EMAIL_TO"]
  ])("(e) %s unset -> rows inserted, sendMail never called, rows remain pending", async (missing) => {
    delete process.env[missing];
    expect(isEmailConfigured()).toBe(false);

    const result = await evaluateIrfAndSendAlerts(PERIOD);

    expect(result).toMatchObject({ created: 2, pending: 2, sent: false });
    expect(mocks.createTransport).not.toHaveBeenCalled();
    expect(mocks.sendMail).not.toHaveBeenCalled();
    expect(state.events.every((row) => row.channels.length === 0)).toBe(true);
  });

  it("(e) once SMTP is configured, the still-pending rows go out in one digest", async () => {
    delete process.env.EMAIL_TO;
    await evaluateIrfAndSendAlerts(PERIOD);
    expect(mocks.sendMail).not.toHaveBeenCalled();

    process.env.EMAIL_TO = SMTP_ENV.EMAIL_TO;
    const result = await evaluateIrfAndSendAlerts(PERIOD);
    expect(result).toMatchObject({ created: 0, pending: 0, sent: true });
    expect(mocks.sendMail).toHaveBeenCalledTimes(1);
  });

  it("(f) ALERTS_ENABLED=false -> no queries at all", async () => {
    process.env.ALERTS_ENABLED = "false";

    const result = await evaluateIrfAndSendAlerts(PERIOD);

    expect(result).toEqual({ evaluated: 0, created: 0, pending: 0, sent: false, skipped: "disabled" });
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.getWatchlist).not.toHaveBeenCalled();
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it("(h) sendMail rejects on run 1 -> channels untouched; run 2 re-sends once and marks (no row sent twice)", async () => {
    mocks.sendMail.mockRejectedValueOnce(new Error("SMTP down"));

    const first = await evaluateIrfAndSendAlerts(PERIOD);
    expect(first).toMatchObject({ created: 2, pending: 2, sent: false });
    expect(state.events.every((row) => row.channels.length === 0)).toBe(true);
    expect(mocks.close).toHaveBeenCalledTimes(1);

    const second = await evaluateIrfAndSendAlerts(PERIOD);
    expect(second).toMatchObject({ created: 0, pending: 0, sent: true });
    expect(state.events.every((row) => row.channels.filter((channel) => channel === "email").length === 1)).toBe(true);

    // Total sendMail calls = 2, successful = 1.
    expect(mocks.sendMail).toHaveBeenCalledTimes(2);
    const outcomes = await Promise.allSettled(mocks.sendMail.mock.results.map((entry) => entry.value as Promise<unknown>));
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const retried = mocks.sendMail.mock.calls[1]?.[0] as { html: string };
    expect(retried.html).toContain("Kab. Merahsari");
    expect(retried.html).toContain("Kota Oranyejaya");

    // A third run sends nothing more.
    await evaluateIrfAndSendAlerts(PERIOD);
    expect(mocks.sendMail).toHaveBeenCalledTimes(2);
  });

  it("has no hardcoded recipient: EMAIL_TO is the only `to`", async () => {
    process.env.EMAIL_TO = "a@example.test,b@example.test";
    await evaluateIrfAndSendAlerts(PERIOD);
    expect((mocks.sendMail.mock.calls[0]?.[0] as { to: string }).to).toBe("a@example.test,b@example.test");
  });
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
