import type { SignedInSession, UserRole } from "../lib/auth";

export interface MockActor {
  sub: string;
  role: UserRole;
  email: string;
  name: string;
  /** Signing in asks for `MOCK_CODE`: from an app that is connected, or to connect one. */
  secondFactor?: "on" | "setup";
}

export const MOCK_PASSWORD = "kata sandi contoh";

/** Accounts that can sign in against the mocks, all with `MOCK_PASSWORD`. */
export const MOCK_ACCOUNTS: readonly MockActor[] = [
  { sub: "admin-demo", role: "admin", email: "admin@contoh.go.id", name: "Dewi Lestari" },
  { sub: "operator-demo", role: "operator", email: "operator@contoh.go.id", name: "Budi Santoso" },
  { sub: "viewer-demo", role: "viewer", email: "pengamat@contoh.go.id", name: "Siti Rahma" },
  { sub: "bendahara-demo", role: "viewer", email: "bendahara@contoh.go.id", name: "Rudi Hartono", secondFactor: "on" },
  { sub: "admin-baru-demo", role: "admin", email: "admin.baru@contoh.go.id", name: "Maya Putri", secondFactor: "setup" }
];
export const MOCK_CODE = "123456";

const VISITOR: MockActor = { sub: "anonymous", role: "public", email: "", name: "" };
const DEVELOPER: MockActor = { sub: "dev-user", role: "admin", email: "dev@localhost.invalid", name: "Pengembang" };

/** Holds who is signed in, as the refresh cookie does for the real server. */
export const MOCK_SESSION_KEY = "petakeu.mock-session";

/** Without a stored session the mocks act like a server with AUTH_DISABLED=true. */
export function mockSession(): MockActor {
  const stored = localStorage.getItem(MOCK_SESSION_KEY);
  if (stored === null) return DEVELOPER;
  return { ...VISITOR, name: "Akun Contoh", ...(JSON.parse(stored) as Partial<MockActor>) };
}

export function storeMockSession(actor: MockActor | null) {
  localStorage.setItem(MOCK_SESSION_KEY, JSON.stringify(actor ?? VISITOR));
}

/** An unsigned token: the mocks only read what is in it. */
function mockToken(actor: MockActor): string {
  return `mock.${btoa(encodeURIComponent(JSON.stringify(actor)))}.unsigned`;
}

export function sessionFor(actor: MockActor): SignedInSession | null {
  if (actor.role === "public") return null;
  const { sub, email, name, role } = actor;
  return { accessToken: mockToken(actor), expiresIn: 600, user: { id: sub, email, name, role } };
}

export function mockAuthorization(actor: Partial<MockActor>): string {
  return `Bearer ${mockToken({ ...VISITOR, ...actor })}`;
}

/** The caller of a mocked request; no token means a visitor. */
export function actorOf(headers: Headers): MockActor {
  const payload = /^Bearer mock\.(.+)\.unsigned$/.exec(headers.get("authorization") ?? "")?.[1];
  return payload ? (JSON.parse(decodeURIComponent(atob(payload))) as MockActor) : VISITOR;
}
