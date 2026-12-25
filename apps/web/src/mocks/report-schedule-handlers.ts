import { http, HttpResponse } from "msw";

import { actorOf } from "./identity";
import { mockTemplateName } from "./report-template-handlers";

import type { ReportSchedule, ReportScheduleInput } from "../types/report-schedule";

/** Mock of `/report-schedules`: operators see their own, administrators everyone's. */

type StoredSchedule = ReportSchedule & { ownerEmail: string };
let schedules: StoredSchedule[] = [];
let sequence = 0;

/** Test helper. */
export function resetReportSchedules(seed: StoredSchedule[] = []): void {
  schedules = seed;
}

const DOMAINS = ["*.go.id"];
const fail = (status: number, error: string) => HttpResponse.json({ error }, { status });

/** The same day next week or month; the exact rule is the server's. */
function nextRunAt({ cadence, time }: ReportScheduleInput): string {
  const next = new Date(Date.now() + (cadence === "weekly" ? 7 : 30) * 86_400_000);
  const [hours, minutes] = time.split(":").map(Number);
  next.setHours(hours, minutes, 0, 0);
  return next.toISOString();
}

function refusal(input: ReportScheduleInput, own: string): string | null {
  if (!input.name) return "Nama jadwal wajib diisi";
  const wrong = input.recipients.filter((address) => address !== own && !DOMAINS.some((domain) => address.endsWith(domain.slice(1))));
  return wrong.length > 0 ? `Alamat ${wrong.join(", ")} tidak termasuk domain yang diizinkan (${DOMAINS.join(", ")})` : null;
}

/** The address is only for the mock itself. */
const answer = ({ ownerEmail: _email, ...schedule }: StoredSchedule): ReportSchedule => schedule;

/** `makeReport` puts the report of a run on the list, and answers its id. */
export const reportScheduleHandlers = (makeReport: (request: Request, schedule: ReportSchedule) => string) => ["/api", "/api/v1"].flatMap((prefix) => {
  const find = (request: Request, id: unknown) => {
    const actor = actorOf(request.headers);
    return schedules.find((schedule) => schedule.id === id && (actor.role === "admin" || schedule.owner.id === actor.sub));
  };
  return [
    http.get(`${prefix}/report-schedules`, ({ request }) => {
      const actor = actorOf(request.headers);
      if (actor.role !== "operator" && actor.role !== "admin") return fail(403, "Peran Anda tidak memiliki izin untuk tindakan ini");
      // A run that was started has finished by the time anyone asks again.
      schedules = schedules.map((schedule) => (schedule.lastStatus === "running" && Date.now() - Date.parse(schedule.lastRunAt!) > 1_000 ? { ...schedule, lastStatus: "sent" } : schedule));
      return HttpResponse.json({ data: schedules.filter((schedule) => find(request, schedule.id)).map(answer), meta: { mailConfigured: true, recipientDomains: DOMAINS } });
    }),
    http.post(`${prefix}/report-schedules`, async ({ request }) => {
      const actor = actorOf(request.headers);
      const input = (await request.json()) as ReportScheduleInput;
      const problem = refusal(input, actor.email);
      if (problem) return fail(400, problem);
      sequence += 1;
      const schedule: StoredSchedule = {
        ...input, ownerEmail: actor.email, templateName: mockTemplateName(input.templateId), id: `c3e00000-0000-4000-8000-${String(sequence).padStart(12, "0")}`, owner: { id: actor.sub, name: actor.name }, nextRunAt: nextRunAt(input), lastRunAt: null, lastStatus: null, lastError: null
      };
      schedules = [...schedules, schedule];
      return HttpResponse.json({ data: answer(schedule) }, { status: 201 });
    }),
    http.put(`${prefix}/report-schedules/:id`, async ({ request, params }) => {
      const existing = find(request, params.id);
      if (!existing) return fail(404, "Jadwal laporan tidak ditemukan");
      const input = (await request.clone().json()) as ReportScheduleInput;
      const problem = refusal(input, existing.ownerEmail);
      if (problem) return fail(400, problem);
      const updated = { ...existing, ...input, templateName: mockTemplateName(input.templateId), nextRunAt: nextRunAt(input) };
      schedules = schedules.map((schedule) => (schedule.id === existing.id ? updated : schedule));
      return HttpResponse.json({ data: answer(updated) });
    }),
    http.delete(`${prefix}/report-schedules/:id`, ({ request, params }) => {
      if (!find(request, params.id)) return fail(404, "Jadwal laporan tidak ditemukan");
      schedules = schedules.filter((schedule) => schedule.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${prefix}/report-schedules/:id/run`, ({ request, params }) => {
      const existing = find(request, params.id);
      if (!existing) return fail(404, "Jadwal laporan tidak ditemukan");
      schedules = schedules.map((schedule) => (schedule.id === existing.id ? { ...schedule, lastRunAt: new Date().toISOString(), lastStatus: "running" } : schedule));
      return HttpResponse.json({ data: { reportId: makeReport(request, existing) } }, { status: 202 });
    })
  ];
});
