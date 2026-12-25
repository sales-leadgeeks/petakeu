import { http, HttpResponse } from "msw";

import { actorOf } from "./identity";
import { mockRegionRef } from "./scopes";

import type { ApiKey, ApiKeyInput, Webhook } from "../types/integration";

/** Mock of `/api-keys` and `/webhooks` (admin only). */

const days = (count: number) => new Date(Date.now() + count * 86_400_000).toISOString();
const seedKeys = (): ApiKey[] => [
  { id: "a1c00000-0000-4000-8000-000000000001", name: "Dasbor Bappeda", hint: "x7Qk", permissions: ["revenue:read", "targets:read"], regions: [], requestsPerMinute: 120, createdBy: "Akun Contoh", creatorDisabled: false, createdAt: days(-80), expiresAt: days(10), lastUsedAt: days(-0.1), status: "active" },
  { id: "a1c00000-0000-4000-8000-000000000002", name: "Portal data lama", hint: "9fTz", permissions: ["revenue:read"], regions: [], requestsPerMinute: 60, createdBy: "Rudi Hartono", creatorDisabled: true, createdAt: days(-400), expiresAt: days(-35), lastUsedAt: days(-36), status: "expired" }
];
const seedWebhooks = (): Webhook[] => [
  {
    id: "b1c00000-0000-4000-8000-000000000001", name: "Dasbor Bappeda", url: "https://bappeda.contoh.go.id/petakeu", createdBy: "Akun Contoh", createdAt: days(-80),
    deliveries: [
      { id: "d1", type: "period.published", status: "waiting", attempts: 2, result: "HTTP 503", createdAt: days(-0.01) },
      { id: "d2", type: "period.published", status: "delivered", attempts: 1, result: "Diterima", createdAt: days(-30) }
    ]
  }
];
let keys = seedKeys();
let webhooks = seedWebhooks();
let sequence = 0;

/** Test helper. */
export function resetMockIntegrations() {
  keys = seedKeys();
  webhooks = seedWebhooks();
}

const fail = (status: number, error: string) => HttpResponse.json({ error }, { status });
const refuse = (request: Request) => (actorOf(request.headers).role === "admin" ? null : fail(403, "Peran Anda tidak memiliki izin untuk tindakan ini"));
const nextId = () => `c1c00000-0000-4000-8000-${String((sequence += 1)).padStart(12, "0")}`;

export const integrationHandlers = ["/api", "/api/v1"].flatMap((prefix) => [
  http.get(`${prefix}/api-keys`, ({ request }) => refuse(request) ?? HttpResponse.json({ data: keys })),
  http.post(`${prefix}/api-keys`, async ({ request }) => {
    const refusal = refuse(request);
    if (refusal) return refusal;
    const { regionIds, expiresInDays, ...input } = (await request.json()) as ApiKeyInput;
    const key = `petakeu_contoh${String(sequence).padStart(4, "0")}`;
    const apiKey: ApiKey = { ...input, id: nextId(), hint: key.slice(-4), regions: regionIds.map(mockRegionRef), createdBy: actorOf(request.headers).name ?? null, creatorDisabled: false, createdAt: days(0), expiresAt: days(expiresInDays), lastUsedAt: null, status: "active" };
    keys = [apiKey, ...keys];
    return HttpResponse.json({ data: { apiKey, key } }, { status: 201 });
  }),
  http.delete(`${prefix}/api-keys/:id`, ({ request, params }) => {
    const refusal = refuse(request);
    if (refusal) return refusal;
    if (!keys.some((key) => key.id === params.id && key.status !== "revoked")) return fail(404, "Kunci API tidak ditemukan atau sudah dicabut");
    keys = keys.map((key) => (key.id === params.id ? { ...key, status: "revoked" } : key));
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${prefix}/webhooks`, ({ request }) => refuse(request) ?? HttpResponse.json({ data: webhooks })),
  http.post(`${prefix}/webhooks`, async ({ request }) => {
    const refusal = refuse(request);
    if (refusal) return refusal;
    const { name, url } = (await request.json()) as Pick<Webhook, "name" | "url">;
    if (!url.startsWith("https://")) return fail(400, "Alamat webhook harus memakai https://");
    const webhook: Webhook = { id: nextId(), name, url, createdBy: actorOf(request.headers).name, createdAt: days(0), deliveries: [] };
    webhooks = [...webhooks, webhook];
    return HttpResponse.json({ data: { webhook, secret: "whsec_contohrahasia" } }, { status: 201 });
  }),
  http.delete(`${prefix}/webhooks/:id`, ({ request, params }) => {
    const refusal = refuse(request);
    if (refusal) return refusal;
    if (!webhooks.some((webhook) => webhook.id === params.id)) return fail(404, "Webhook tidak ditemukan");
    webhooks = webhooks.filter((webhook) => webhook.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${prefix}/webhooks/:id/ping`, ({ request, params }) => {
    const refusal = refuse(request);
    if (refusal) return refusal;
    webhooks = webhooks.map((webhook) => (webhook.id === params.id ? { ...webhook, deliveries: [{ id: nextId(), type: "ping" as const, status: "delivered" as const, attempts: 1, result: "Diterima", createdAt: days(0) }, ...webhook.deliveries].slice(0, 5) } : webhook));
    return new HttpResponse(null, { status: 202 });
  })
]);
