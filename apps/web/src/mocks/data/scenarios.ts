import { addMonths, format } from "date-fns";

import { regions } from "./regions";

export interface PaymentRecord {
  regionId: string;
  period: string;
  revenueType: string;
  amount: number;
  published: boolean;
}

export interface ScenarioDataset {
  key: string;
  payments: PaymentRecord[];
  warnings?: string[];
  defaultPeriod: string;
}

// 24 months (2023-09..2025-08) so year-over-year comparisons have a baseline.
const PERIOD_START = new Date("2023-09-01T00:00:00Z");
const PERIODS = Array.from({ length: 24 }, (_, index) => format(addMonths(PERIOD_START, index), "yyyy-MM"));

const recentSeries: Record<string, number[]> = {
  "city-jakarta": [80, 82, 84, 85, 87, 88, 90, 92, 93, 95, 97, 100].map((value) => value * 1_000_000),
  "city-bandung": [38, 39, 40, 41, 42, 43, 43.5, 44, 45, 45.5, 46, 47].map((value) => value * 1_000_000),
  "city-semarang": [32, 33, 34, 34.5, 35, 36, 37, 37.5, 38, 38.5, 39, 40].map((value) => value * 1_000_000),
  "city-surabaya": [58, 59, 60, 61, 62, 63, 64, 64.5, 65, 66, 67, 68].map((value) => value * 1_000_000),
  "city-denpasar": [18, 18.5, 19, 19.5, 20, 20.5, 21, 21.5, 22, 22.5, 23, 24].map((value) => value * 1_000_000),
  "city-makassar": [28, 28.5, 29, 29.5, 30, 30.5, 31, 31.5, 32, 32.5, 33, 34].map((value) => value * 1_000_000)
};

/** Prepends a deterministic prior year (~8% lower, rounded to Rp 100.000) to each 12-month series. */
function withPriorYear(series: Record<string, number[]>): Record<string, number[]> {
  const result: Record<string, number[]> = {};
  for (const [regionId, values] of Object.entries(series)) {
    const priorYear = values.map((value) => Math.round(value / 1.08 / 100_000) * 100_000);
    result[regionId] = [...priorYear, ...values];
  }
  return result;
}

const baseSeries = withPriorYear(recentSeries);

function applySpike(series: Record<string, number[]>) {
  const result: Record<string, number[]> = {};
  for (const [regionId, values] of Object.entries(series)) {
    result[regionId] = [...values];
  }
  // The last index corresponds to 2025-08 in PERIODS array
  const spikeIndex = PERIODS.length - 1;
  result["city-surabaya"][spikeIndex] = 155_000_000;
  result["city-jakarta"][spikeIndex] = 180_000_000;
  return result;
}

function buildRecords(series: Record<string, number[]>): PaymentRecord[] {
  const records: PaymentRecord[] = [];
  for (const [regionId, values] of Object.entries(series)) {
    values.forEach((amount, index) => {
      records.push({
        regionId,
        period: PERIODS[index],
        revenueType: "setoran",
        amount,
        published: true
      });
    });
  }
  return records;
}

const scenarioCache = new Map<string, ScenarioDataset>();

function createScenario(key: string): ScenarioDataset {
  switch (key) {
    case "spike": {
      const records = buildRecords(applySpike(baseSeries));
      return {
        key: "spike",
        payments: records,
        defaultPeriod: PERIODS[PERIODS.length - 1]
      };
    }
    case "missing-geometry": {
      const records = buildRecords(baseSeries);
      return {
        key: "missing-geometry",
        payments: records,
        warnings: [
          "Makassar tidak memiliki boundary spasial, data diabaikan dari peta namun tetap tersedia dalam ringkasan."
        ],
        defaultPeriod: PERIODS[PERIODS.length - 1]
      };
    }
    // Latest month: Denpasar has not reported, Semarang reported zero, Bandung also reported
    // PKB, and Surabaya's report is not published yet.
    case "partial": {
      const latest = PERIODS[PERIODS.length - 1];
      const records = buildRecords(baseSeries)
        .filter((record) => !(record.regionId === "city-denpasar" && record.period === latest))
        .map((record) => ({
          ...record,
          amount: record.regionId === "city-semarang" && record.period === latest ? 0 : record.amount,
          published: !(record.regionId === "city-surabaya" && record.period === latest)
        }));
      records.push({ regionId: "city-bandung", period: latest, revenueType: "pkb", amount: 12_000_000, published: true });
      return { key: "partial", payments: records, defaultPeriod: latest };
    }
    case "empty":
      return { key: "empty", payments: [], defaultPeriod: PERIODS[PERIODS.length - 1] };
    case "normal":
    default: {
      const records = buildRecords(baseSeries);
      return {
        key: "normal",
        payments: records,
        defaultPeriod: PERIODS[PERIODS.length - 1]
      };
    }
  }
}

export function getScenarioDataset(key: string): ScenarioDataset {
  if (!scenarioCache.has(key)) {
    scenarioCache.set(key, createScenario(key));
  }
  return scenarioCache.get(key)!;
}

export const allRegions = regions;
