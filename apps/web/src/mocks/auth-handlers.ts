import { http, HttpResponse } from "msw";

import { MOCK_ACCOUNTS, MOCK_CODE, MOCK_PASSWORD, actorOf, mockSession, sessionFor, storeMockSession } from "./identity";

import type { UserSession } from "../types/account";

/** Mock of `/auth` and `PATCH /me`. Links: `#token=reset-ok` and `#token=invite-ok`; other tokens are invalid. */

const seedSessions = (): UserSession[] => [
  {
    id: "session-1", createdAt: "2026-12-20T01:00:00.000Z", lastUsedAt: new Date().toISOString(), ipAddress: "10.20.1.15",
    userAgent: navigator.userAgent, current: true
  },
  {
    id: "session-2", createdAt: "2026-12-18T03:00:00.000Z", lastUsedAt: "2026-12-22T08:30:00.000Z", ipAddress: "10.20.4.7",
    userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36", current: false
  }
];
let sessions = seedSessions();
const failures = new Map<string, number>();

const fail = (status: number, error: string, code: string) => HttpResponse.json({ error, details: { code } }, { status });
const done = () => new HttpResponse(null, { status: 204 });
const linkInvalid = () => fail(410, "Tautan ini tidak berlaku lagi. Minta tautan baru", "LINK_INVALID");
const wrongCode = (status: number) => fail(status, "Kode salah atau sudah dipakai", "WRONG_CODE");
const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const uriFor = (email: string) => `otpauth://totp/Petakeu:${encodeURIComponent(email)}?secret=${SECRET}&issuer=Petakeu&algorithm=SHA1&digits=6&period=30`;
const RECOVERY_CODES = Array.from({ length: 10 }, (_, index) => `abcd-efgh-ijkl-${String(index + 22)}mn`);
/** Null while the account has no second factor. */
let recoveryCodesLeft: number | null = null;
let recoveryCodesKept = false;
const acceptsCode = (code: string) => code.trim() === MOCK_CODE || RECOVERY_CODES.includes(code.trim().toLowerCase());
const weak = (password: string) => (password.length < 12 ? fail(422, "Kata sandi minimal 12 karakter", "WEAK_PASSWORD") : null);
const INVITED = { sub: "invited-demo", role: "operator" as const, email: "undangan@contoh.go.id", name: "Rina Wulandari" };

export const authHandlers = ["/api", "/api/v1"].flatMap((prefix) => [
  http.get(`${prefix}/auth/options`, () => HttpResponse.json({ data: { passwordResetByEmail: true, sso: { label: "SSO Pemprov Contoh", decidesAccess: false, passwords: false } } })),
  http.post(`${prefix}/auth/refresh`, () =>
    window.sessionStorage.getItem("petakeu.mock-fail") === "session"
      ? HttpResponse.json({ error: "Terjadi kesalahan pada server" }, { status: 503 })
      : HttpResponse.json({ data: sessionFor(mockSession()) })
  ),
  http.post<never, { email: string; password: string }>(`${prefix}/auth/login`, async ({ request }) => {
    const { email, password } = await request.json();
    const address = email.trim().toLowerCase();
    const failed = failures.get(address) ?? 0;
    if (failed >= 5) return fail(429, "Terlalu banyak percobaan masuk. Coba lagi dalam 1 menit", "LOGIN_LOCKED");
    const account = MOCK_ACCOUNTS.find((item) => item.email === address);
    if (!account || password !== MOCK_PASSWORD) {
      failures.set(address, failed + 1);
      return fail(401, "Email atau kata sandi salah", "WRONG_CREDENTIALS");
    }
    failures.delete(address);
    if (account.secondFactor) {
      return HttpResponse.json({
        data: { twoFactor: { challenge: account.sub, ...(account.secondFactor === "setup" ? { setup: { secret: SECRET, uri: uriFor(address) } } : {}) } }
      });
    }
    sessions = seedSessions();
    storeMockSession(account);
    return HttpResponse.json({ data: sessionFor(account) });
  }),
  http.post<never, { challenge: string; code: string }>(`${prefix}/auth/second-factor`, async ({ request }) => {
    const { challenge, code } = await request.json();
    const account = MOCK_ACCOUNTS.find((item) => item.sub === challenge);
    if (!account) return fail(401, "Waktu untuk memasukkan kode habis. Masuk kembali dari awal", "CHALLENGE_ENDED");
    if (!acceptsCode(code)) return wrongCode(401);
    sessions = seedSessions();
    recoveryCodesLeft = 10;
    recoveryCodesKept = false;
    storeMockSession(account);
    return HttpResponse.json({ data: { ...sessionFor(account), ...(account.secondFactor === "setup" ? { recoveryCodes: RECOVERY_CODES } : {}) } });
  }),
  // The provider answers at once. `code=mock-batal` stands for cancelling there.
  http.post(`${prefix}/auth/oidc/start`, () => HttpResponse.json({ data: { url: `${window.location.origin}/login/sso?code=mock-ok&state=mock` } })),
  http.post<never, { query: string }>(`${prefix}/auth/oidc/finish`, async ({ request }) => {
    const code = new URLSearchParams((await request.json()).query).get("code");
    if (code !== "mock-ok") return fail(403, "Anda membatalkan masuk, atau SSO Pemprov Contoh menolaknya", "SSO_DENIED");
    const account = { sub: "sso-demo", role: "viewer" as const, email: "tri@contoh.go.id", name: "Tri Handayani" };
    sessions = seedSessions();
    storeMockSession(account);
    return HttpResponse.json({ data: sessionFor(account) });
  }),
  http.get(`${prefix}/auth/two-factor`, () =>
    HttpResponse.json({ data: { enabled: recoveryCodesLeft !== null, available: true, required: false, recoveryCodesLeft: recoveryCodesLeft ?? 0, recoveryCodesKept } })
  ),
  http.post(`${prefix}/auth/two-factor/recovery-codes/kept`, () => {
    recoveryCodesKept = true;
    return done();
  }),
  http.post<never, { password: string }>(`${prefix}/auth/two-factor/setup`, async ({ request }) => {
    if ((await request.json()).password !== MOCK_PASSWORD) return fail(422, "Kata sandi saat ini salah", "WRONG_CREDENTIALS");
    return HttpResponse.json({ data: { secret: SECRET, uri: uriFor(mockSession().email), token: "setup" } });
  }),
  http.post<never, { code: string }>(`${prefix}/auth/two-factor/enable`, async ({ request }) => {
    if ((await request.json()).code !== MOCK_CODE) return wrongCode(422);
    recoveryCodesLeft = 10;
    recoveryCodesKept = false;
    return HttpResponse.json({ data: { recoveryCodes: RECOVERY_CODES } });
  }),
  http.post<never, { code: string }>(`${prefix}/auth/two-factor/recovery-codes`, async ({ request }) => {
    if (!acceptsCode((await request.json()).code)) return wrongCode(422);
    recoveryCodesLeft = 10;
    recoveryCodesKept = false;
    return HttpResponse.json({ data: { recoveryCodes: RECOVERY_CODES } });
  }),
  http.post<never, { code: string }>(`${prefix}/auth/two-factor/disable`, async ({ request }) => {
    if (!acceptsCode((await request.json()).code)) return wrongCode(422);
    recoveryCodesLeft = null;
    return done();
  }),
  http.post(`${prefix}/auth/logout`, () => {
    storeMockSession(null);
    return done();
  }),
  http.post(`${prefix}/auth/logout-all`, () => {
    storeMockSession(null);
    return done();
  }),
  http.post(`${prefix}/auth/forgot-password`, () => HttpResponse.json({ data: { message: "Terkirim" } }, { status: 202 })),
  http.post<never, { token: string; password: string }>(`${prefix}/auth/reset-password`, async ({ request }) => {
    const { token, password } = await request.json();
    if (token !== "reset-ok") return linkInvalid();
    storeMockSession(null);
    return weak(password) ?? done();
  }),
  http.post<never, { token: string }>(`${prefix}/auth/invite`, async ({ request }) => {
    if ((await request.json()).token !== "invite-ok") return linkInvalid();
    const { email, name, role } = INVITED;
    return HttpResponse.json({ data: { email, name, role, expiresAt: "2099-01-01T00:00:00.000Z" } });
  }),
  http.post<never, { token: string; name: string; password: string }>(`${prefix}/auth/accept-invite`, async ({ request }) => {
    const { token, name, password } = await request.json();
    if (token !== "invite-ok") return linkInvalid();
    const refused = weak(password);
    if (refused) return refused;
    const account = { ...INVITED, name };
    storeMockSession(account);
    return HttpResponse.json({ data: sessionFor(account) }, { status: 201 });
  }),
  http.post<never, { currentPassword: string; newPassword: string }>(`${prefix}/auth/change-password`, async ({ request }) => {
    const { currentPassword, newPassword } = await request.json();
    if (currentPassword !== MOCK_PASSWORD) return fail(422, "Kata sandi saat ini salah", "WRONG_CREDENTIALS");
    sessions = sessions.filter((session) => session.current);
    return weak(newPassword) ?? HttpResponse.json({ data: sessionFor(mockSession()) });
  }),
  http.get(`${prefix}/auth/sessions`, () => HttpResponse.json({ data: sessions })),
  http.delete<{ id: string }>(`${prefix}/auth/sessions/:id`, ({ params }) => {
    sessions = sessions.filter((session) => session.id !== params.id);
    return done();
  }),
  http.patch<never, { name: string }>(`${prefix}/me`, async ({ request }) => {
    const { name } = await request.json();
    const actor = { ...actorOf(request.headers), name };
    storeMockSession(actor);
    return HttpResponse.json({ data: sessionFor(actor)?.user });
  })
]);
