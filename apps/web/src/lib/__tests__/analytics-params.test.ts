import { describe, expect, it } from "vitest";

import {
  analyticsParamDefaults,
  mergeAnalyticsParams,
  parseAnalyticsParams,
  serializeAnalyticsParams,
  type AnalyticsParamValues
} from "../analytics-params";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";

describe("parseAnalyticsParams", () => {
  it("returns defaults derived from the selected period when the URL has no filters", () => {
    expect(parseAnalyticsParams(new URLSearchParams("period=2024-09&region=Bandung"), "2024-09")).toEqual({
      from: "2024-01",
      to: "2024-09",
      provinceIds: [],
      ranking: "total",
      amountBasis: "gross",
      revenueTypes: [],
      comparison: "yoy"
    });
  });

  it("normalises a quarter default period to its last month", () => {
    expect(analyticsParamDefaults("2024-Q3").to).toBe("2024-09");
  });

  it("reads valid values", () => {
    const params = new URLSearchParams(
      `from=2024-01&to=2024-06&prov=${UUID_A},${UUID_B}&rank=growth&basis=net&jenis=pkb,PKB;drop,pkb&cmp=mom&unknown=1`
    );
    expect(parseAnalyticsParams(params, "2024-09")).toEqual({
      from: "2024-01",
      to: "2024-06",
      provinceIds: [UUID_A, UUID_B],
      ranking: "growth",
      amountBasis: "net",
      revenueTypes: ["pkb"],
      comparison: "mom"
    });
  });

  it("falls back to defaults for invalid values", () => {
    // The name of before is in links that people have kept.
    for (const name of ["average_monthly", "monthly_average"]) expect(parseAnalyticsParams(new URLSearchParams(`rank=${name}`), "2024-09").ranking).toBe("average_monthly");
    const params = new URLSearchParams("from=2024-13&to=bogus&rank=bogus&basis=gross%20net&cmp=wow&prov=%3Cscript%3E,,");
    expect(parseAnalyticsParams(params, "2024-09")).toEqual(analyticsParamDefaults("2024-09"));
  });

  it("keeps valid province ids, drops invalid ones and duplicates", () => {
    const params = new URLSearchParams(`prov=${UUID_A},not valid!,${UUID_A},prov-31`);
    expect(parseAnalyticsParams(params, "2024-09").provinceIds).toEqual([UUID_A, "prov-31"]);
  });

  it("accepts a quarter in from/to and an explicitly cleared bound", () => {
    const params = new URLSearchParams("from=2024-Q1&to=");
    const parsed = parseAnalyticsParams(params, "2024-09");
    expect(parsed.from).toBe("2024-03");
    expect(parsed.to).toBe("");
  });
});

describe("serializeAnalyticsParams", () => {
  const defaults = analyticsParamDefaults("2024-09");

  it("omits every key equal to its default", () => {
    expect(serializeAnalyticsParams(defaults, defaults)).toEqual({});
  });

  it("writes changed keys only", () => {
    expect(serializeAnalyticsParams({ ...defaults, ranking: "surplus", provinceIds: [UUID_A, UUID_B] }, defaults)).toEqual({
      rank: "surplus",
      prov: `${UUID_A},${UUID_B}`
    });
  });

  it("round-trips through the URL", () => {
    const values: AnalyticsParamValues = {
      from: "2024-01",
      to: "",
      provinceIds: [UUID_B],
      ranking: "target_achievement",
      amountBasis: "share",
      revenueTypes: ["pkb", "pbb_p2"],
      comparison: "qoq"
    };
    const url = new URLSearchParams(serializeAnalyticsParams(values, defaults));
    expect(parseAnalyticsParams(url, "2024-09")).toEqual(values);
  });
});

describe("mergeAnalyticsParams", () => {
  it("preserves period and region and replaces only analytics keys", () => {
    const defaults = analyticsParamDefaults("2024-09");
    const current = new URLSearchParams("period=2024-09&region=Bandung&rank=growth&basis=net");
    const next = mergeAnalyticsParams(current, { ...defaults, amountBasis: "share" }, defaults);
    expect(next.get("period")).toBe("2024-09");
    expect(next.get("region")).toBe("Bandung");
    expect(next.get("rank")).toBeNull();
    expect(next.get("basis")).toBe("share");
  });
});
