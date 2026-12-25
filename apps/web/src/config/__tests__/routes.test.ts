import { describe, expect, it } from "vitest";

import { APP_ROUTES, canAccessRoute, getRouteByPath } from "../routes";

describe("application route registry", () => {
  it("exposes the stable page URLs", () => {
    expect(APP_ROUTES.map((route) => route.path)).toEqual([
      "/map",
      "/analytics",
      "/alerts",
      "/reports",
      "/uploads",
      "/bantuan",
      "/about",
      "/admin/audit",
      "/admin/report-builder",
      "/admin/approvals",
      "/admin/targets",
      "/admin/fiscal-rules",
      "/admin/users",
      "/admin/region-aliases",
      "/admin/integrations",
      "/admin/failed-work"
    ]);
  });

  it("enforces the role hierarchy for known identities", () => {
    const analytics = getRouteByPath("/analytics");
    const uploads = getRouteByPath("/uploads");
    const audit = getRouteByPath("/admin/audit");

    expect(analytics && canAccessRoute("public", analytics)).toBe(false);
    expect(analytics && canAccessRoute("viewer", analytics)).toBe(true);
    expect(uploads && canAccessRoute("viewer", uploads)).toBe(false);
    expect(uploads && canAccessRoute("operator", uploads)).toBe(true);
    expect(audit && canAccessRoute("operator", audit)).toBe(false);
    expect(audit && canAccessRoute("admin", audit)).toBe(true);
  });

  it("keeps the users page admin-only in the tools section", () => {
    const scopes = getRouteByPath("/admin/users");
    expect(scopes?.section).toBe("tools");
    expect(scopes && canAccessRoute("operator", scopes)).toBe(false);
    expect(scopes && canAccessRoute(null, scopes)).toBe(false);
    expect(scopes && canAccessRoute("admin", scopes)).toBe(true);
  });

  it("keeps the region-aliases admin page admin-only in the tools section", () => {
    const aliases = getRouteByPath("/admin/region-aliases");
    expect(aliases?.label).toBe("Alias Wilayah");
    expect(aliases?.section).toBe("tools");
    expect(aliases && canAccessRoute("viewer", aliases)).toBe(false);
    expect(aliases && canAccessRoute("operator", aliases)).toBe(false);
    expect(aliases && canAccessRoute(null, aliases)).toBe(false);
    expect(aliases && canAccessRoute("admin", aliases)).toBe(true);
  });

  it("keeps the targets admin page admin-only", () => {
    const targets = getRouteByPath("/admin/targets");
    expect(targets?.section).toBe("tools");
    expect(targets && canAccessRoute("operator", targets)).toBe(false);
    expect(targets && canAccessRoute(null, targets)).toBe(false);
    expect(targets && canAccessRoute("admin", targets)).toBe(true);
  });

  it("keeps the approval queue admin-only", () => {
    const approvals = getRouteByPath("/admin/approvals");
    expect(approvals?.label).toBe("Persetujuan");
    expect(approvals && canAccessRoute("viewer", approvals)).toBe(false);
    expect(approvals && canAccessRoute("operator", approvals)).toBe(false);
    expect(approvals && canAccessRoute(null, approvals)).toBe(false);
    expect(approvals && canAccessRoute("admin", approvals)).toBe(true);
  });

  it("uses Indonesian navigation copy and titles", () => {
    expect(getRouteByPath("/map")?.label).toBe("Peta Panas");
    expect(getRouteByPath("/map")?.title).toBe("Peta Panas & Visualisasi Spasial");
    expect(getRouteByPath("/reports")?.title).toBe("Ringkasan Laporan Pendapatan & Ekspor");
    expect(getRouteByPath("/uploads")?.title).toBe("Unggah Data Excel (Validasi & Unggah Massal)");
    expect(getRouteByPath("/admin/audit")?.label).toBe("Jejak Audit");
    expect(getRouteByPath("/admin/audit")?.title).toBe("Jejak Audit — Kepatuhan & Tata Kelola");
    const copy = APP_ROUTES.flatMap((route) => [route.label, route.title]).join(" ");
    for (const english of ["Heatmap", "Revenue", "Bulk Upsert", "Audit Trail", "Governance"]) {
      expect(copy).not.toContain(english);
    }
  });

  it("never treats an anonymous identity as an admin", () => {
    const audit = getRouteByPath("/admin/audit");
    expect(audit && canAccessRoute(null, audit)).toBe(false);
  });
});
