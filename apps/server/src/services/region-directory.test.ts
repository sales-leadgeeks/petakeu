import { describe, expect, it } from "vitest";

import { regionNameKey } from "../utils/region-name";

import { RegionDirectory, type DirectoryRegion } from "./region-directory";

const region = (id: string, code: string, kemendagriCode: string, name: string, parentId: string | null = null): DirectoryRegion => ({
  id,
  code,
  kemendagriCode,
  name,
  level: parentId ? 2 : 1,
  parentId
});

const directory = new RegionDirectory(
  [
    region("jateng", "33", "33", "Jawa Tengah"),
    region("diy", "34", "34", "DI Yogyakarta"),
    region("aceh", "11", "11", "Aceh"),
    region("ps", "95", "93", "Papua Selatan"),
    region("kudus", "3319", "33.19", "Kabupaten Kudus", "jateng"),
    region("kab-magelang", "3308", "33.08", "Kabupaten Magelang", "jateng"),
    region("kota-magelang", "3371", "33.71", "Kota Magelang", "jateng"),
    region("simeulue", "1101", "11.09", "Kabupaten Simeulue", "aceh"),
    region("aceh-selatan", "1103", "11.01", "Kabupaten Aceh Selatan", "aceh"),
    region("kota-yogya", "3471", "34.71", "Kota Yogyakarta", "diy"),
    region("merauke", "9501", "93.01", "Kabupaten Merauke", "ps"),
    region("kotabaru", "6302", "63.02", "Kabupaten Kotabaru", "kalsel")
  ],
  [
    { normalizedAlias: "yogyakarta", regionId: "diy", level: 1, parentId: null },
    { normalizedAlias: "9401", regionId: "merauke", level: 2, parentId: null }
  ]
);
const ids = (value: string, scope = {}) => directory.findByName(value, scope).map((match) => match.id);

describe("regionNameKey", () => {
  it.each([
    ["KAB. KUDUS", "kudus", "kabupaten"],
    ["Kabupaten Kudus", "kudus", "kabupaten"],
    ["Kota Administrasi Jakarta Pusat", "jakartapusat", "kota"],
    ["Kab. Kep. Selayar", "kepulauanselayar", "kabupaten"],
    ["Kotabaru", "kotabaru", null],
    ["Banjar Masin", "banjarmasin", null],
    ["Prop. Jawa Tengah", "jawatengah", null]
  ])("%s -> %s (%s)", (value, key, kind) => {
    expect(regionNameKey(value)).toEqual({ key, kind });
  });
});

describe("RegionDirectory", () => {
  it("matches names whatever their prefix, case and spacing", () => {
    for (const spelling of ["Kab. Kudus", "KABUPATEN KUDUS", "kudus"]) expect(ids(spelling)).toEqual(["kudus"]);
  });

  it("keeps kota and kabupaten apart and reports a bare shared name as ambiguous", () => {
    expect(ids("Kota Magelang")).toEqual(["kota-magelang"]);
    expect(ids("Kab Magelang")).toEqual(["kab-magelang"]);
    expect(ids("Magelang")).toHaveLength(2);
  });

  it("limits by province and level", () => {
    expect(ids("Yogyakarta", { level: 1 })).toEqual(["diy"]);
    expect(ids("Kudus", { provinceId: "diy" })).toEqual([]);
  });

  it("reads a dotted code as Kemendagri and a plain one as BPS", () => {
    expect(directory.findByCode("1101")?.id).toBe("simeulue");
    expect(directory.findByCode("11.01")?.id).toBe("aceh-selatan");
    expect(directory.findByCode("9999")).toBeNull();
  });

  it("still accepts BPS codes from before the 2022 provinces of Papua", () => {
    expect(directory.findByCode("9401")?.id).toBe("merauke");
    expect(directory.findByCode("9501")?.id).toBe("merauke");
  });
});
