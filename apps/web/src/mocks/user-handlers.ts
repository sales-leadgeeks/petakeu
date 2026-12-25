import { http, HttpResponse } from "msw";

import { MOCK_ACCOUNTS, actorOf } from "./identity";
import { mockRegionRef, scopesStore } from "./scopes";

import type { InviteInput, ManagedUser, OpenInvite } from "../types/user";

/** Mock of `/users` (admin only). It has no mail server, so every link is handed to the admin. */

type StoredUser = Omit<ManagedUser, "regions">;

const seedUsers = (): StoredUser[] =>
  [...MOCK_ACCOUNTS, { sub: "operator-jatim", role: "operator" as const, email: "jatim@contoh.go.id", name: "Agus Wijaya", secondFactor: undefined }].map((account, index) => ({
    id: account.sub,
    email: account.email,
    name: account.name,
    role: account.role as StoredUser["role"],
    disabled: false,
    sso: false,
    twoFactor: account.secondFactor === "on",
    lastLoginAt: `2026-12-${20 + index}T02:15:00.000Z`,
    createdAt: "2026-01-05T01:00:00.000Z",
    activeSessions: 1
  }));

let users = seedUsers();
let invites: OpenInvite[] = [];
let sequence = 0;

/** Test helper. */
export function resetMockUsers() {
  users = seedUsers();
  invites = [];
}

const fail = (status: number, error: string, code?: string) => HttpResponse.json({ error, details: code ? { code } : undefined }, { status });
const present = (user: StoredUser): ManagedUser => ({ ...user, regions: (scopesStore.get(user.id) ?? []).map(mockRegionRef) });
const refuse = (request: Request) => (actorOf(request.headers).role === "admin" ? null : fail(403, "Peran Anda tidak memiliki izin untuk tindakan ini"));
const link = (path: string) => HttpResponse.json({ data: { sent: false, link: `${window.location.origin}${path}` } });

function addInvite(input: InviteInput, invitedBy: string) {
  sequence += 1;
  invites = [
    {
      id: `invite-${sequence}`, email: input.email.toLowerCase(), name: input.name, role: input.role,
      regions: input.role === "admin" ? [] : input.regionIds.map(mockRegionRef), invitedBy,
      createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), expired: false
    },
    ...invites.filter((invite) => invite.email !== input.email.toLowerCase())
  ];
  return link("/accept-invite#token=invite-ok");
}

export const userHandlers = ["/api", "/api/v1"].flatMap((prefix) => [
  http.get(`${prefix}/users`, ({ request }) => refuse(request) ?? HttpResponse.json({ data: users.map(present) })),
  http.get(`${prefix}/users/invites`, ({ request }) => refuse(request) ?? HttpResponse.json({ data: invites })),
  http.post<never, InviteInput>(`${prefix}/users/invites`, async ({ request }) => {
    const refused = refuse(request);
    if (refused) return refused;
    const input = await request.json();
    if (users.some((user) => user.email === input.email.toLowerCase())) return fail(409, "Email ini sudah memiliki akun", "EMAIL_TAKEN");
    return addInvite(input, actorOf(request.headers).name);
  }),
  http.post<{ id: string }>(`${prefix}/users/invites/:id/renew`, ({ request, params }) => {
    const refused = refuse(request);
    if (refused) return refused;
    const invite = invites.find((item) => item.id === params.id);
    if (!invite) return fail(404, "Undangan tidak ditemukan atau sudah dipakai");
    return addInvite({ ...invite, regionIds: invite.regions.map((region) => region.regionId) }, invite.invitedBy);
  }),
  http.delete<{ id: string }>(`${prefix}/users/invites/:id`, ({ request, params }) => {
    const refused = refuse(request);
    if (refused) return refused;
    invites = invites.filter((invite) => invite.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.patch<{ id: string }, { role?: StoredUser["role"]; email?: string; disabled?: boolean }>(`${prefix}/users/:id`, async ({ request, params }) => {
    const refused = refuse(request);
    if (refused) return refused;
    const user = users.find((item) => item.id === params.id);
    if (!user) return fail(404, "Pengguna tidak ditemukan");
    const next = { ...user, ...(await request.json()) };
    if (users.some((item) => item.id !== user.id && item.email === next.email)) return fail(409, "Email ini sudah memiliki akun", "EMAIL_TAKEN");
    if (user.role === "admin" && !user.disabled && (next.role !== "admin" || next.disabled)) {
      if (user.id === actorOf(request.headers).sub) return fail(409, "Anda tidak dapat menurunkan peran atau menonaktifkan akun sendiri. Minta admin lain", "OWN_ACCOUNT");
      if (users.filter((item) => item.role === "admin" && !item.disabled).length === 1) return fail(409, "Harus ada minimal satu admin aktif", "LAST_ADMIN");
    }
    if (next.disabled) next.activeSessions = 0;
    users = users.map((item) => (item.id === user.id ? next : item));
    return HttpResponse.json({ data: present(next) });
  }),
  http.put<{ id: string }, { regionIds: string[] }>(`${prefix}/users/:id/regions`, async ({ request, params }) => {
    const refused = refuse(request);
    if (refused) return refused;
    const user = users.find((item) => item.id === params.id);
    if (!user) return fail(404, "Pengguna tidak ditemukan");
    const { regionIds } = await request.json();
    if (regionIds.length > 0) scopesStore.set(user.id, regionIds);
    else scopesStore.delete(user.id);
    return HttpResponse.json({ data: present(user) });
  }),
  http.post(`${prefix}/users/:id/reset-password`, ({ request }) => refuse(request) ?? link("/reset-password#token=reset-ok")),
  http.post<{ id: string }>(`${prefix}/users/:id/end-sessions`, ({ request, params }) => {
    const refused = refuse(request);
    if (refused) return refused;
    const ended = users.find((user) => user.id === params.id)?.activeSessions ?? 0;
    users = users.map((user) => (user.id === params.id ? { ...user, activeSessions: 0 } : user));
    return HttpResponse.json({ data: { ended } });
  }),
  http.post<{ id: string }>(`${prefix}/users/:id/reset-two-factor`, ({ request, params }) => {
    const refused = refuse(request);
    if (refused) return refused;
    users = users.map((user) => (user.id === params.id ? { ...user, twoFactor: false, activeSessions: 0 } : user));
    return new HttpResponse(null, { status: 204 });
  })
]);
