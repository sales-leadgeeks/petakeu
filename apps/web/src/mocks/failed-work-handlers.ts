import { http, HttpResponse } from "msw";

import { actorOf } from "./identity";

import type { FailedWork } from "../types/failed-work";

/** Mock of `/failed-work` (admin only). */

const seed = (): FailedWork[] => [
  { kind: "upload", id: "f1e00000-0000-4000-8000-000000000001", title: "setoran-jateng-juli.xlsx", person: "Budi Santoso", detail: "ECONNREFUSED: connect ECONNREFUSED 10.0.0.5:9000", failedAt: "2026-12-24T03:12:00.000Z", mayHaveArrived: false },
  { kind: "mail", id: "f1e00000-0000-4000-8000-000000000002", title: "Rekap bulanan: November 2026", person: "kepala@contoh.go.id", detail: "ECONNRESET", failedAt: "2026-12-24T00:31:00.000Z", mayHaveArrived: true }
];
let items = seed();
let restarted = 0;

const fail = (status: number, error: string) => HttpResponse.json({ error }, { status });
const refuse = (request: Request) => (actorOf(request.headers).role === "admin" ? null : fail(403, "Peran Anda tidak memiliki izin untuk tindakan ini"));

export const failedWorkHandlers = ["/api", "/api/v1"].flatMap((prefix) => {
  const take = (kind: unknown, id: unknown) => {
    const found = items.some((item) => item.kind === kind && item.id === id);
    items = items.filter((item) => item.kind !== kind || item.id !== id);
    return found ? new HttpResponse(null, { status: 204 }) : fail(409, "Pekerjaan ini sudah dicoba lagi atau diabaikan");
  };
  return [
    http.get(`${prefix}/failed-work`, ({ request }) => refuse(request) ?? HttpResponse.json({ data: items, meta: { waiting: { upload: restarted, report: 0, mail: 0, webhook: 0 } } })),
    http.post(`${prefix}/failed-work/retry`, ({ request }) => {
      const started = items.filter((item) => !item.mayHaveArrived).length;
      items = items.filter((item) => item.mayHaveArrived);
      restarted += started;
      return refuse(request) ?? HttpResponse.json({ data: { started } });
    }),
    http.post(`${prefix}/failed-work/:kind/:id/retry`, ({ request, params }) => refuse(request) ?? take(params.kind, params.id)),
    http.delete(`${prefix}/failed-work/:kind/:id`, ({ request, params }) => refuse(request) ?? take(params.kind, params.id))
  ];
});
