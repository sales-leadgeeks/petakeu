import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();

vi.mock("../db/postgres", () => ({ getPgPool: () => ({ query }) }));

import {
  createReportTemplate,
  deleteReportTemplate,
  getReportTemplate,
  listReportTemplates,
  updateReportTemplate,
} from "./report-template-service";

import type { ReportTemplateInput } from "../types/report-template";

const TEMPLATE_ID = "33333333-3333-4333-8333-333333333333";
const layout = [
  { id: "s-1", type: "executive-summary", title: "Ringkasan Eksekutif" },
  { id: "s-2", type: "top-10-rank", title: "10 Teratas" },
];
const branding = { documentTitle: "", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", instansiName: "BPKAD", pejabatName: "Budi", pejabatNIP: "1980", includeAnnexes: true };
const row = {
  id: TEMPLATE_ID,
  name: "Laporan Bulanan",
  description: "Standar",
  layout_config: layout,
  branding_config: branding,
  is_default: false,
  created_by: "admin-1",
  created_at: new Date("2026-10-01T00:00:00Z"),
  updated_at: new Date("2026-10-02T00:00:00Z"),
};
const input: ReportTemplateInput = {
  name: "Laporan Bulanan",
  description: "Standar",
  layout: layout as ReportTemplateInput["layout"],
  branding,
};
const duplicate = () => Object.assign(new Error("duplicate key"), { code: "23505" });

beforeEach(() => {
  query.mockReset();
});

describe("listReportTemplates", () => {
  it("orders by updated_at then name and limits to 200 by default", async () => {
    const summary = { id: TEMPLATE_ID, name: "Laporan Bulanan", description: "Standar", isDefault: false };
    query.mockResolvedValue({ rows: [{ ...summary, updatedAt: row.updated_at }] });

    const templates = await listReportTemplates();

    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("FROM report_templates");
    expect(sql).toContain("ORDER BY updated_at DESC, name ASC");
    expect(sql).toContain("LIMIT $1::int");
    expect(sql).not.toContain("WHERE");
    expect(values).toEqual([200]);
    expect(templates).toEqual([{ ...summary, updatedAt: "2026-10-02T00:00:00.000Z" }]);
    // With their logos a list could be megabytes.
    expect(sql).not.toContain("branding_config");
  });

  it("passes a custom limit as a parameter", async () => {
    query.mockResolvedValue({ rows: [] });

    await listReportTemplates(5);

    expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual([5]);
  });
});

describe("getReportTemplate", () => {
  it("parses malformed JSON columns defensively", async () => {
    const stored = [
      { ...row, layout_config: { not: "an array" }, branding_config: ["nope"] },
      { ...row, layout_config: "{broken json", branding_config: null },
      {
        ...row,
        layout_config: [null, { id: "x", type: "bogus", title: "Bad" }, { id: "ok", type: "custom-text", title: "Teks" }],
        branding_config: { instansiName: 42, pejabatName: "Sari", includeAnnexes: "yes" },
      },
    ];
    for (const one of stored) query.mockResolvedValueOnce({ rows: [one] });
    const [first, second, third] = [await getReportTemplate(TEMPLATE_ID), await getReportTemplate(TEMPLATE_ID), await getReportTemplate(TEMPLATE_ID)];

    const defaults = { documentTitle: "", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", instansiName: "", pejabatName: "", pejabatNIP: "", includeAnnexes: false };
    expect(first.layout).toEqual([]);
    expect(first.branding).toEqual(defaults);
    expect(second.layout).toEqual([]);
    expect(second.branding).toEqual(defaults);
    expect(third.layout).toEqual([{ id: "ok", type: "custom-text", title: "Teks", text: "" }]);
    expect(third.branding).toEqual({ ...defaults, pejabatName: "Sari" });
  });

  it("selects by uuid", async () => {
    query.mockResolvedValue({ rows: [row] });

    const template = await getReportTemplate(TEMPLATE_ID);

    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("WHERE id = $1::uuid");
    expect(values).toEqual([TEMPLATE_ID]);
    expect(template.id).toBe(TEMPLATE_ID);
  });

  it("answers 404 when no row matches", async () => {
    query.mockResolvedValue({ rows: [] });

    await expect(getReportTemplate(TEMPLATE_ID)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("createReportTemplate", () => {
  it("inserts with JSON columns and the actor as created_by and updated_by ($5 twice)", async () => {
    query.mockResolvedValue({ rows: [row] });

    const template = await createReportTemplate("admin-1", input);

    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("INSERT INTO report_templates (name, description, layout_config, branding_config, created_by, updated_by)");
    expect(sql).toContain("VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $5)");
    expect(values).toEqual(["Laporan Bulanan", "Standar", JSON.stringify(layout), JSON.stringify(branding), "admin-1"]);
    expect(template.createdBy).toBe("admin-1");
  });

  it("maps a unique violation to 409 REPORT_TEMPLATE_DUPLICATE", async () => {
    query.mockRejectedValue(duplicate());

    await expect(createReportTemplate("admin-1", input)).rejects.toMatchObject({
      statusCode: 409,
      details: { code: "REPORT_TEMPLATE_DUPLICATE" },
    });
  });

  it("rethrows other database errors", async () => {
    query.mockRejectedValue(Object.assign(new Error("boom"), { code: "XX000" }));

    await expect(createReportTemplate("admin-1", input)).rejects.toThrow("boom");
  });
});

describe("updateReportTemplate", () => {
  it("sets every editable field plus updated_by and updated_at", async () => {
    query.mockResolvedValue({ rows: [row] });

    await updateReportTemplate("admin-2", TEMPLATE_ID, input);

    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("UPDATE report_templates");
    expect(sql).toContain("SET name = $2, description = $3, layout_config = $4::jsonb, branding_config = $5::jsonb");
    expect(sql).toContain("updated_by = $6, updated_at = NOW()");
    expect(sql).toContain("WHERE id = $1::uuid");
    expect(values).toEqual([TEMPLATE_ID, "Laporan Bulanan", "Standar", JSON.stringify(layout), JSON.stringify(branding), "admin-2"]);
  });

  it("answers 404 when no row is updated", async () => {
    query.mockResolvedValue({ rows: [] });

    await expect(updateReportTemplate("admin-1", TEMPLATE_ID, input)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("maps a unique violation to 409", async () => {
    query.mockRejectedValue(duplicate());

    await expect(updateReportTemplate("admin-1", TEMPLATE_ID, input)).rejects.toMatchObject({
      statusCode: 409,
      details: { code: "REPORT_TEMPLATE_DUPLICATE" },
    });
  });
});

describe("deleteReportTemplate", () => {
  it("deletes by uuid", async () => {
    query.mockResolvedValue({ rowCount: 1, rows: [] });

    await deleteReportTemplate(TEMPLATE_ID);

    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("DELETE FROM report_templates WHERE id = $1::uuid");
    expect(values).toEqual([TEMPLATE_ID]);
  });

  it("answers 404 for an unknown id", async () => {
    query.mockResolvedValue({ rowCount: 0, rows: [] });

    await expect(deleteReportTemplate(TEMPLATE_ID)).rejects.toMatchObject({ statusCode: 404 });
  });
});
