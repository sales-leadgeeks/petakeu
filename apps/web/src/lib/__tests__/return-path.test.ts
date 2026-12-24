import { describe, expect, it } from "vitest";

import { linkToken, loginPath, safeReturnPath } from "../return-path";

describe("return path after signing in", () => {
  it.each([
    ["/analytics?period=2026-01&jenis=pkb", "/analytics?period=2026-01&jenis=pkb"],
    [null, "/map"],
    ["", "/map"],
    ["https://jahat.example/x", "/map"],
    ["//jahat.example/x", "/map"],
    ["/\\jahat.example/x", "/map"],
    ["javascript:alert(1)", "/map"],
    ["//", "/map"],
    ["/.//jahat.example/x", "/map"],
    ["/login?next=%2Flogin", "/map"]
  ])("%s leads to %s", (next, expected) => expect(safeReturnPath(next)).toBe(expected));

  it("is part of the sign-in address when it is not the default page", () => {
    expect(loginPath({ pathname: "/map", search: "" })).toBe("/login");
    expect(loginPath({ pathname: "/uploads", search: "?tab=riwayat" })).toBe("/login?next=%2Fuploads%3Ftab%3Driwayat");
  });

  it("reads the secret of a mailed link", () => {
    expect(linkToken("#token=abc-_1")).toBe("abc-_1");
    expect(linkToken("")).toBeNull();
    expect(linkToken("#token=")).toBeNull();
  });
});
