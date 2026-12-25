import { http, HttpResponse } from "msw";

import { allRegions, getScenarioDataset } from "./data/scenarios";
import { MOCK_ACCOUNTS, actorOf } from "./identity";

import type { UserRole } from "../lib/auth";
import type { Alert, AlertStatus } from "../types/alert";
import type { AppNotification, NotificationPreference } from "../types/notification";

/** Mock of `/alerts` and `/notifications`. What was read or changed survives a reload of the page, as on the server. */

interface InboxState {
  alerts: Array<Omit<Alert, "read">>;
  /** `user|alert` */
  reads: string[];
  messages: Array<AppNotification & { userId: string }>;
  preferences: Record<string, { inApp: boolean; email: boolean }>;
}

const STORE_KEY = "petakeu.mock-inbox";
const startOfToday = () => new Date(new Date().setHours(0, 0, 0, 0)).toISOString();

function seedAlert(id: string, regionId: string, provinceName: string, category: Alert["category"], irf: number, reason: string): Array<Omit<Alert, "read">> {
  const region = allRegions.find((item) => item.id === regionId);
  return region ? [{
    id, regionId, regionName: region.name, provinceName, period: getScenarioDataset("normal").defaultPeriod, category, irf, reasons: [reason], createdAt: startOfToday(),
    status: "open", statusNote: null, statusChangedAt: null, statusChangedBy: null, assignee: null
  }] : [];
}

const seed = (): InboxState => ({
  alerts: [
    ...seedAlert("a1e00000-0000-4000-8000-000000000001", "city-bandung", "Jawa Barat", "red", 60, "Setoran turun >50% dibanding rata-rata"),
    ...seedAlert("a1e00000-0000-4000-8000-000000000002", "city-surabaya", "Jawa Timur", "orange", 40, "Setoran turun >20% dibanding rata-rata")
  ],
  reads: [],
  messages: MOCK_ACCOUNTS.filter((account) => account.role !== "viewer").map((account, index) => ({
    id: `b2e00000-0000-4000-8000-00000000000${index + 1}`, userId: account.sub, kind: "approval", title: "Unggahan setoran-juli.xlsx menunggu tinjauan",
    body: "Budi Santoso mengajukan setoran-juli.xlsx untuk Juli 2026 untuk disetujui.", link: "/admin/approvals", createdAt: startOfToday(), readAt: null
  })),
  preferences: {}
});

function load(): InboxState {
  const stored = sessionStorage.getItem(STORE_KEY);
  return stored ? (JSON.parse(stored) as InboxState) : seed();
}
function change<T>(edit: (state: InboxState) => T): T {
  const state = load();
  const result = edit(state);
  sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
  return result;
}

const LEVEL: Record<UserRole, number> = { public: 0, viewer: 1, operator: 2, admin: 3 };
const fail = (status: number, error: string) => HttpResponse.json({ error }, { status });
const may = (request: Request, role: UserRole) => LEVEL[actorOf(request.headers).role] >= LEVEL[role];
const FORBIDDEN = "Peran Anda tidak memiliki izin untuk tindakan ini";
const NOT_FOUND = "Peringatan tidak ditemukan";
const PAGE = 25;

const present = (state: InboxState, userId: string, alert: Omit<Alert, "read">): Alert => ({ ...alert, read: state.reads.includes(`${userId}|${alert.id}`) });
const unreadAlerts = (state: InboxState, userId: string) => state.alerts.filter((alert) => alert.status === "open" && !state.reads.includes(`${userId}|${alert.id}`));

const PEOPLE = MOCK_ACCOUNTS.filter((account) => LEVEL[account.role] >= LEVEL.operator).map((account) => ({ id: account.sub, name: account.name }));

const KINDS: Array<Omit<NotificationPreference, "inApp" | "email"> & { role: UserRole; defaults: { inApp: boolean | null; email: boolean | null } }> = [
  { kind: "approval", role: "operator", label: "Persetujuan unggahan", description: "Unggahan menunggu tinjauan, atau unggahan Anda diberi catatan, disetujui, atau dipublikasikan.", defaults: { inApp: true, email: true } },
  { kind: "alert_assigned", role: "operator", label: "Peringatan ditugaskan kepada Anda", description: "Seseorang meminta Anda menindaklanjuti peringatan fiskal.", defaults: { inApp: true, email: true } },
  { kind: "alert_digest", role: "viewer", label: "Ringkasan peringatan harian", description: "Setiap pagi, bila ada peringatan fiskal baru untuk wilayah Anda.", defaults: { inApp: null, email: false } },
  { kind: "report", role: "viewer", label: "Laporan selesai", description: "Laporan yang Anda minta sudah siap atau gagal dibuat.", defaults: { inApp: true, email: false } },
  { kind: "schedule", role: "operator", label: "Jadwal laporan bermasalah", description: "Laporan terjadwal Anda gagal dibuat atau tidak sampai ke penerimanya.", defaults: { inApp: true, email: true } }
];

function preferencesOf(request: Request): NotificationPreference[] {
  const { sub } = actorOf(request.headers);
  const chosen = load().preferences;
  return KINDS.filter((kind) => may(request, kind.role)).map(({ kind, label, description, defaults }) => {
    const own = chosen[`${sub}|${kind}`];
    return { kind, label, description, inApp: defaults.inApp === null ? null : own?.inApp ?? defaults.inApp, email: defaults.email === null ? null : own?.email ?? defaults.email };
  });
}

/** `from`: the states an alert may be in; anything else answers 409. */
function answerAlert(status: AlertStatus, from: AlertStatus[], refusal: string) {
  return async ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
    if (!may(request, "operator")) return fail(403, FORBIDDEN);
    const { note } = ((await request.json().catch(() => null)) ?? {}) as { note?: string };
    const actor = actorOf(request.headers);
    return change((state) => {
      const alert = state.alerts.find((item) => item.id === params.id);
      if (!alert) return fail(404, NOT_FOUND);
      if (!from.includes(alert.status)) return fail(409, refusal);
      Object.assign(alert, { status, statusNote: note ?? null, statusChangedAt: new Date().toISOString(), statusChangedBy: actor.name });
      state.reads = state.reads.filter((read) => status !== "open" || !read.endsWith(`|${alert.id}`) || read.startsWith(`${actor.sub}|`));
      state.reads.push(`${actor.sub}|${alert.id}`);
      return HttpResponse.json({ data: present(state, actor.sub, alert) });
    });
  };
}

export const inboxHandlers = ["/api", "/api/v1"].flatMap((prefix) => [
  http.get(`${prefix}/alerts`, ({ request }) => {
    if (!may(request, "viewer")) return fail(401, "Silakan masuk terlebih dahulu");
    const { sub } = actorOf(request.headers);
    const search = new URL(request.url).searchParams;
    const state = load();
    const matching = state.alerts.filter((alert) =>
      (!search.get("category") || alert.category === search.get("category")) && (search.get("assigned") !== "me" || alert.assignee?.id === sub)
      && (search.get("unread") !== "true" || !state.reads.includes(`${sub}|${alert.id}`)));
    const count = (status: AlertStatus) => matching.filter((alert) => alert.status === status).length;
    const found = matching.filter((alert) => !search.get("status") || alert.status === search.get("status"));
    const page = Number(search.get("page") ?? 1);
    return HttpResponse.json({
      data: found.slice((page - 1) * PAGE, page * PAGE).map((alert) => present(state, sub, alert)),
      meta: { counts: { open: count("open"), acknowledged: count("acknowledged"), closed: count("closed") }, total: found.length, page, pageSize: PAGE }
    });
  }),
  http.post(`${prefix}/alerts/read`, async ({ request }) => {
    const { sub } = actorOf(request.headers);
    const { ids } = (await request.json()) as { ids?: string[] };
    change((state) => { state.reads.push(...(ids ?? unreadAlerts(state, sub).map((alert) => alert.id)).map((id) => `${sub}|${id}`)); });
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${prefix}/alerts/:id/assignees`, ({ request }) => (may(request, "operator") ? HttpResponse.json({ data: PEOPLE }) : fail(403, FORBIDDEN))),
  http.post(`${prefix}/alerts/:id/assign`, async ({ request, params }) => {
    if (!may(request, "operator")) return fail(403, FORBIDDEN);
    const { userId } = (await request.json()) as { userId: string | null };
    const { sub } = actorOf(request.headers);
    return change((state) => {
      const alert = state.alerts.find((item) => item.id === params.id);
      if (!alert) return fail(404, NOT_FOUND);
      const assignee = PEOPLE.find((person) => person.id === userId) ?? null;
      if (userId && !assignee) return fail(400, "Orang ini tidak dapat menangani wilayah tersebut");
      alert.assignee = assignee;
      return HttpResponse.json({ data: present(state, sub, alert) });
    });
  }),
  http.post(`${prefix}/alerts/:id/acknowledge`, answerAlert("acknowledged", ["open"], "Peringatan ini sudah ditindaklanjuti")),
  http.post(`${prefix}/alerts/:id/reopen`, answerAlert("open", ["acknowledged", "closed"], "Peringatan ini masih terbuka")),

  http.get(`${prefix}/notifications/summary`, ({ request }) => {
    if (!may(request, "viewer")) return fail(401, "Silakan masuk terlebih dahulu");
    const { sub } = actorOf(request.headers);
    const state = load();
    return HttpResponse.json({ data: { messages: state.messages.filter((message) => message.userId === sub && !message.readAt).length, alerts: unreadAlerts(state, sub).length } });
  }),
  http.get(`${prefix}/notifications/preferences`, ({ request }) => HttpResponse.json({ data: preferencesOf(request) })),
  http.put(`${prefix}/notifications/preferences/:kind`, async ({ request, params }) => {
    const choice = (await request.clone().json()) as { inApp: boolean; email: boolean };
    change((state) => { state.preferences[`${actorOf(request.headers).sub}|${params.kind as string}`] = choice; });
    return HttpResponse.json({ data: preferencesOf(request) });
  }),
  http.get(`${prefix}/notifications`, ({ request }) => {
    const { sub } = actorOf(request.headers);
    return HttpResponse.json({ data: load().messages.filter((message) => message.userId === sub).map(({ userId: _userId, ...message }) => message), meta: { hasMore: false } });
  }),
  http.post(`${prefix}/notifications/read`, async ({ request }) => {
    const { sub } = actorOf(request.headers);
    const { ids } = (await request.json()) as { ids?: string[] };
    change((state) => {
      for (const message of state.messages) if (message.userId === sub && (!ids || ids.includes(message.id))) message.readAt ??= new Date().toISOString();
    });
    return new HttpResponse(null, { status: 204 });
  })
]);
