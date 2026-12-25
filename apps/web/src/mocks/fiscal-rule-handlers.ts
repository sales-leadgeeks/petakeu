import { http, HttpResponse } from "msw";

import { REVENUE_TYPES, addPeriodMonths } from "./data/revenue";
import { allRegions, getScenarioDataset } from "./data/scenarios";

import type { FiscalRule, FiscalRuleInput, FiscalRulePreview } from "../types/fiscal-rule";

const seedRules = (): FiscalRule[] => [
  {
    id: "rule-national", revenueType: null, revenueTypeName: null, regionId: null, regionName: null, regionLevel: null, rate: 0.15,
    effectiveFrom: "1900-01", effectiveTo: null, version: 1, voided: false, reason: "Bagian provinsi 15% sesuai ADR-003", createdBy: "system:migration",
    createdAt: "2025-01-01T00:00:00.000Z", endedBy: null, endedAt: null, endReason: null
  }
];
let rules = seedRules();
let sequence = 0;

/** Test helper. */
export function resetFiscalRules(): void {
  rules = seedRules();
}

const sameScope = (rule: FiscalRule, input: FiscalRuleInput) => rule.revenueType === input.revenueType && rule.regionId === input.regionId;

const CONTINUATION = "Lanjutan versi";

/** Same outcome as `planRule` on the server. */
function plan(input: FiscalRuleInput) {
  const live = rules.filter((rule) => !rule.voided && sameScope(rule, input));
  const replaced = live.find((rule) => rule.effectiveFrom <= input.effectiveFrom && (rule.effectiveTo === null || rule.effectiveTo >= input.effectiveFrom)) ?? null;
  if (!replaced) return { replaced, voids: false, dropped: null, resumes: null, resumesUntil: null };
  const voids = replaced.effectiveFrom === input.effectiveFrom;
  const next = live.find((rule) => replaced.effectiveTo && rule.effectiveFrom === addPeriodMonths(replaced.effectiveTo, 1) && rule.reason.startsWith(CONTINUATION));
  const dropped = next && (!input.effectiveTo || input.effectiveTo >= next.effectiveFrom) ? next : null;
  const last = dropped ?? replaced;
  const covered = input.effectiveTo === null || (last.effectiveTo !== null && last.effectiveTo <= input.effectiveTo);
  const before = dropped ?? (voids ? live.find((rule) => rule.effectiveTo === addPeriodMonths(replaced.effectiveFrom, -1)) : replaced);
  const resumes = !covered && before ? { from: addPeriodMonths(input.effectiveTo!, 1), rate: before.rate, version: before.version } : null;
  return { replaced, voids, dropped, resumes, resumesUntil: last.effectiveTo };
}

function preview(input: FiscalRuleInput): FiscalRulePreview {
  const dataset = getScenarioDataset("normal");
  const to = dataset.defaultPeriod;
  const from = addPeriodMonths(to, -11);
  const covered = dataset.payments.filter((payment) => {
    const region = allRegions.find((item) => item.id === payment.regionId);
    return (
      payment.period >= from && payment.period <= to &&
      (input.regionId === null || payment.regionId === input.regionId || region?.parentId === input.regionId) &&
      (input.revenueType === null || payment.revenueType === input.revenueType)
    );
  });
  const gross = covered.reduce((total, payment) => total + payment.amount, 0);
  const { replaced, resumes } = plan(input);
  const [currentShare, newShare] = [Math.round(gross * 0.15), Math.round(gross * input.rate)];
  return {
    supersedes: replaced,
    resumes: resumes && { from: resumes.from, rate: resumes.rate },
    estimate: { from, to, affectedRegions: new Set(covered.map((payment) => payment.regionId)).size, gross, currentShare, newShare, difference: newShare - currentShare },
    unchangedPayments: covered.filter((payment) => payment.period >= input.effectiveFrom && (!input.effectiveTo || payment.period <= input.effectiveTo)).length
  };
}

function add(input: FiscalRuleInput, version: number): FiscalRule {
  const region = allRegions.find((item) => item.id === input.regionId);
  sequence += 1;
  const rule: FiscalRule = {
    ...input,
    id: `rule-${sequence}`,
    revenueTypeName: REVENUE_TYPES.find((type) => type.code === input.revenueType)?.name ?? null,
    regionName: region?.name ?? null,
    regionLevel: region ? (region.level === "province" ? 1 : 2) : null,
    version,
    voided: false,
    createdBy: "Dewi Lestari",
    createdAt: new Date().toISOString(),
    endedBy: null,
    endedAt: null,
    endReason: null
  };
  rules = [rule, ...rules];
  return rule;
}

export const fiscalRuleHandlers = ["/api", "/api/v1"].flatMap((prefix) => [
  http.get(`${prefix}/revenue-types`, () => HttpResponse.json({ data: REVENUE_TYPES })),
  http.get(`${prefix}/fiscal-rules`, () => HttpResponse.json({ data: rules })),
  http.post(`${prefix}/fiscal-rules/preview`, async ({ request }) => HttpResponse.json({ data: preview((await request.json()) as FiscalRuleInput) })),
  http.post(`${prefix}/fiscal-rules`, async ({ request }) => {
    const input = (await request.json()) as FiscalRuleInput;
    const { replaced, voids, dropped, resumes, resumesUntil } = plan(input);
    const later = rules.some((rule) => !rule.voided && sameScope(rule, input) && rule !== replaced && rule !== dropped && rule.effectiveFrom >= input.effectiveFrom && (!input.effectiveTo || rule.effectiveFrom <= input.effectiveTo));
    if (later) return HttpResponse.json({ error: "Sudah ada aturan untuk wilayah dan jenis yang sama pada periode tersebut" }, { status: 409 });
    const version = Math.max(0, ...rules.filter((rule) => sameScope(rule, input)).map((rule) => rule.version)) + 1;
    rules = rules.map((rule) => {
      if (rule === dropped || (rule === replaced && voids)) return { ...rule, voided: true, endReason: `Dibatalkan dan digantikan oleh versi ${version}` };
      return rule === replaced ? { ...rule, effectiveTo: addPeriodMonths(input.effectiveFrom, -1), endReason: `Digantikan oleh versi ${version}` } : rule;
    });
    const rule = add(input, version);
    if (resumes) add({ ...input, rate: resumes.rate, effectiveFrom: resumes.from, effectiveTo: resumesUntil, reason: `${CONTINUATION} ${resumes.version} setelah versi ${version} berakhir` }, version + 1);
    return HttpResponse.json({ data: rule }, { status: 201 });
  }),
  http.post(`${prefix}/fiscal-rules/:id/end`, async ({ request, params }) => {
    const body = (await request.json()) as { effectiveTo: string; reason: string };
    const rule = rules.find((item) => item.id === params.id);
    if (!rule) return HttpResponse.json({ error: "Aturan tidak ditemukan" }, { status: 404 });
    const ended = { ...rule, effectiveTo: body.effectiveTo, endReason: body.reason, endedBy: "Dewi Lestari", endedAt: new Date().toISOString() };
    rules = rules.map((item) => (item === rule ? ended : item));
    return HttpResponse.json({ data: ended });
  })
]);
