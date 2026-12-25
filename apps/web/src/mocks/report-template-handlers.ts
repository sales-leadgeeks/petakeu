import { http, HttpResponse } from "msw";

import { mockPrintableReport } from "./data/printable-report";
import { actorOf } from "./identity";

import type { UserRole } from "../lib/auth";
import type { ReportSection, ReportTemplate, ReportTemplateBranding, ReportTemplateInput } from "../types/report-template";

/**
 * In-memory mock of `/report-templates` (shared library): operator+ may read, admin may write.
 * Names are unique case-insensitively (mirrors `report_templates_name_lower_idx`); a clash answers 409.
 */

const ROLE_LEVEL: Record<UserRole, number> = { public: 0, viewer: 1, operator: 2, admin: 3 };

const DEFAULT_BRANDING: ReportTemplateBranding = {
  documentTitle: "", instansiName: "", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", pejabatName: "", pejabatNIP: "", includeAnnexes: false
};

function seedTemplates(): ReportTemplate[] {
  return [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Laporan Bulanan Standar",
      description: "Ringkasan eksekutif, peta panas, dan 10 peringkat teratas.",
      layout: [
        { id: "seed-1", type: "executive-summary", title: "Ringkasan Eksekutif" },
        { id: "seed-2", type: "heatmap-snapshot", title: "Cuplikan Peta Panas" },
        { id: "seed-3", type: "top-10-rank", title: "10 Peringkat Teratas" }
      ],
      branding: { ...DEFAULT_BRANDING, instansiName: "BPKAD", includeAnnexes: true },
      isDefault: true,
      createdBy: null,
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z"
    }
  ];
}

let templates: ReportTemplate[] = seedTemplates();

/** Restore the seeded library (tests). */
export function __resetReportTemplatesForTests() {
  templates = seedTemplates();
}

const actorFrom = (request: Request) => actorOf(request.headers);

function forbidden() {
  return HttpResponse.json({ error: "Forbidden" }, { status: 403 });
}

function notFound() {
  return HttpResponse.json({ error: "Templat laporan tidak ditemukan", code: "REPORT_TEMPLATE_NOT_FOUND" }, { status: 404 });
}

function duplicate() {
  return HttpResponse.json(
    {
      error: "Nama templat sudah dipakai (huruf besar/kecil dianggap sama).",
      code: "REPORT_TEMPLATE_DUPLICATE"
    },
    { status: 409 }
  );
}

function parseInput(body: unknown): ReportTemplateInput | null {
  if (typeof body !== "object" || body === null) return null;
  const source = body as Record<string, unknown>;
  const name = typeof source.name === "string" ? source.name.trim() : "";
  if (name.length < 1 || name.length > 80) return null;
  const description = typeof source.description === "string" ? source.description : null;
  if (description !== null && description.length > 500) return null;
  const layout: ReportSection[] = Array.isArray(source.layout)
    ? source.layout
        .filter((item): item is ReportSection => typeof item === "object" && item !== null && typeof (item as ReportSection).id === "string")
        .slice(0, 40)
    : [];
  const brandingSource = typeof source.branding === "object" && source.branding !== null ? (source.branding as Partial<ReportTemplateBranding>) : {};
  const branding: ReportTemplateBranding = { ...DEFAULT_BRANDING, ...brandingSource };
  return { name, description, layout, branding };
}

function nameTaken(name: string, exceptId?: string) {
  const lower = name.toLowerCase();
  return templates.some((template) => template.id !== exceptId && template.name.toLowerCase() === lower);
}

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `tpl-${Math.random().toString(36).slice(2)}`;
}

export const reportTemplateHandlers = ["/api", "/api/v1"].flatMap((prefix) => [
  http.get(`${prefix}/report-templates`, ({ request }) => {
    if (ROLE_LEVEL[actorFrom(request).role] < ROLE_LEVEL.operator) return forbidden();
    const sorted = [...templates].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
    return HttpResponse.json({ data: sorted.map(({ id, name, description, isDefault, updatedAt }) => ({ id, name, description, isDefault, updatedAt })) });
  }),
  http.get(`${prefix}/report-templates/preview-data`, ({ request }) => (ROLE_LEVEL[actorFrom(request).role] < ROLE_LEVEL.operator ? forbidden() : HttpResponse.json({ data: mockPrintableReport() }))),
  // The mocks have no server that makes PDFs; any token shows the example.
  http.get(`${prefix}/print/report`, ({ request }) => (request.headers.get("Authorization") === "Bearer contoh" ? HttpResponse.json({ data: mockPrintableReport() }) : notFound())),
  http.get(`${prefix}/report-templates/:id`, ({ request, params }) => {
    if (ROLE_LEVEL[actorFrom(request).role] < ROLE_LEVEL.operator) return forbidden();
    const template = templates.find((item) => item.id === String(params.id));
    return template ? HttpResponse.json({ data: template }) : notFound();
  }),
  http.post(`${prefix}/report-templates`, async ({ request }) => {
    const actor = actorFrom(request);
    if (actor.role !== "admin") return forbidden();
    const input = parseInput(await request.json().catch(() => null));
    if (!input) return HttpResponse.json({ error: "Data templat tidak valid" }, { status: 400 });
    if (nameTaken(input.name)) return duplicate();
    const now = new Date().toISOString();
    const template: ReportTemplate = { id: newId(), ...input, isDefault: false, createdBy: actor.sub, createdAt: now, updatedAt: now };
    templates = [template, ...templates];
    return HttpResponse.json({ data: template }, { status: 201 });
  }),
  http.put(`${prefix}/report-templates/:id`, async ({ request, params }) => {
    if (actorFrom(request).role !== "admin") return forbidden();
    const id = String(params.id);
    const existing = templates.find((item) => item.id === id);
    if (!existing) return notFound();
    const input = parseInput(await request.json().catch(() => null));
    if (!input) return HttpResponse.json({ error: "Data templat tidak valid" }, { status: 400 });
    if (nameTaken(input.name, id)) return duplicate();
    const updated: ReportTemplate = { ...existing, ...input, updatedAt: new Date().toISOString() };
    templates = templates.map((item) => (item.id === id ? updated : item));
    return HttpResponse.json({ data: updated });
  }),
  http.delete(`${prefix}/report-templates/:id`, ({ request, params }) => {
    if (actorFrom(request).role !== "admin") return forbidden();
    const id = String(params.id);
    if (!templates.some((item) => item.id === id)) return notFound();
    templates = templates.filter((item) => item.id !== id);
    return new HttpResponse(null, { status: 204 });
  })
]);

/** For the other mocks that name a template. */
export const mockTemplateName = (id: string | null | undefined): string | null => templates.find((template) => template.id === id)?.name ?? null;
