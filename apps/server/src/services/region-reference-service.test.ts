import { describe, expect, it } from "vitest";

import { matchExistingRegions, readOfficialRegions } from "./region-reference-service";

const row = (id: string, code: string, name: string, level = 2, kemendagriCode: string | null = null) => ({ id, code, name, level, kemendagriCode });

describe("official region list", () => {
  it("has 38 provinces and 514 kabupaten/kota with unique codes and existing parents", async () => {
    const regions = await readOfficialRegions();
    const provinces = regions.filter((region) => region.level === 1);
    const regencies = regions.filter((region) => region.level === 2);
    expect([provinces.length, regencies.length]).toEqual([38, 514]);
    expect(new Set(regions.map((region) => region.code)).size).toBe(552);
    expect(new Set(regions.map((region) => region.kemendagriCode)).size).toBe(552);
    const provinceCodes = new Set(provinces.map((region) => region.code));
    for (const region of regencies) {
      expect(provinceCodes.has(region.code.slice(0, 2)), region.name).toBe(true);
      expect(region.name).toMatch(/^(Kabupaten|Kota) \S.*\S$/);
      expect(region.kemendagriCode).toMatch(/^\d{2}\.\d{2}$/);
    }
  });

  it("covers the 2022 provinces and keeps the codes they replaced", async () => {
    const regions = await readOfficialRegions();
    const byCode = new Map(regions.map((region) => [region.code, region]));
    expect(["91", "92", "94", "95", "96", "97"].map((code) => byCode.get(code)?.name)).toEqual([
      "Papua Barat", "Papua Barat Daya", "Papua", "Papua Selatan", "Papua Tengah", "Papua Pegunungan"
    ]);
    const renumbered = regions.filter((region) => region.previousCode);
    expect(renumbered).toHaveLength(26);
    // A replaced code must never be reused, or old files would silently change region.
    for (const region of renumbered) expect(byCode.has(region.previousCode!), region.name).toBe(false);
  });
});

describe("matchExistingRegions", () => {
  it("follows the name users saw when the stored code belongs to another city", async () => {
    const official = await readOfficialRegions();
    const { matches, unknown } = matchExistingRegions(official, [
      row("bandung", "3271", "Kota Bandung"),
      row("selayar", "7301", "Kab. Selayar"),
      row("mamuju", "7671", "Kota Mamuju"),
      row("sorong", "9171", "Kota Sorong"),
      row("papua", "94", "Papua", 1),
      row("custom", "9999", "Wilayah Uji")
    ]);
    expect(matches.get("3273")).toBe("bandung");
    expect(matches.has("3271")).toBe(false);
    expect(matches.get("7301")).toBe("selayar");
    expect(matches.get("7604")).toBe("mamuju");
    expect(matches.get("9271")).toBe("sorong");
    expect(matches.get("94")).toBe("papua");
    expect(unknown.map((region) => region.id)).toEqual(["custom"]);
  });

  it("matches already official rows by code even after a rename", async () => {
    const official = await readOfficialRegions();
    const { matches } = matchExistingRegions(official, [row("toba", "1206", "Kabupaten Toba Samosir", 2, "12.12")]);
    expect(matches.get("1206")).toBe("toba");
  });
});
