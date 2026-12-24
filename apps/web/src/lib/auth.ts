import { useSyncExternalStore } from "react";

import { buildUrl } from "../config/api";

export type UserRole = "public" | "viewer" | "operator" | "admin";

export interface SignedInUser {
  id: string;
  email: string;
  name: string;
  role: Exclude<UserRole, "public">;
}

/** Answer of every endpoint that signs someone in. The refresh token is in an HttpOnly cookie. */
export interface SignedInSession {
  accessToken: string;
  /** Seconds. */
  expiresIn: number;
  user: SignedInUser;
}

export interface AuthState {
  /** `unreachable`: the server could not be asked who this is. */
  status: "loading" | "signed-in" | "visitor" | "unreachable";
  user: SignedInUser | null;
  /** Null until known; `public` for visitors. */
  role: UserRole | null;
  /** True when a session ended by itself, not by signing out. */
  expired: boolean;
  /** Changes whenever someone else takes over this tab. Nothing may be carried across. */
  epoch: number;
}

/**
 * The access token lives only in this module, so scripts from elsewhere cannot
 * read it from storage. It is renewed with the refresh cookie when it runs out.
 */
let accessToken: { value: string; expiresAt: number } | null = null;
let state: AuthState = { status: "loading", user: null, role: null, expired: false, epoch: 0 };
let renewal: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Renew this long before the end, so that a request does not arrive with a dead token. */
const RENEW_BEFORE_MS = 30_000;
const CHANNEL = "petakeu-session";
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);

function update(next: Omit<AuthState, "epoch">) {
  const settledBefore = state.status === "signed-in" || state.status === "visitor";
  const changed = settledBefore && (state.user?.id !== next.user?.id || state.role !== next.role);
  state = { ...next, epoch: changed ? state.epoch + 1 : state.epoch };
  for (const listener of listeners) listener();
}

function applySession(session: SignedInSession) {
  accessToken = { value: session.accessToken, expiresAt: Date.now() + session.expiresIn * 1000 };
  update({ status: "signed-in", user: session.user, role: session.user.role, expired: false });
}

function forgetSession(expired: boolean) {
  accessToken = null;
  update({ status: "visitor", user: null, role: "public", expired });
}

/** Called with the answer of a sign-in. Other tabs follow. */
export function signedIn(session: SignedInSession) {
  applySession(session);
  channel?.postMessage(session.user.id);
}

/** Called after signing out. Other tabs follow. */
export function signedOut() {
  forgetSession(false);
  channel?.postMessage(null);
}

/** After a change of the own name. */
export function userChanged(user: SignedInUser) {
  update({ status: "signed-in", user, role: user.role, expired: false });
}

if (channel) {
  channel.onmessage = (event: MessageEvent<string | null>) => {
    if (event.data === (state.user?.id ?? null)) return;
    if (event.data === null) forgetSession(false);
    else void renewSession().catch(() => undefined);
  };
}

/** One tab at a time: each renewal replaces the cookie the next one needs. */
async function oneTabAtATime(work: () => Promise<void>): Promise<void> {
  await (navigator.locks ? navigator.locks.request(CHANNEL, work) : work());
}

async function requestSession(): Promise<void> {
  try {
    const response = await fetch(buildUrl("/auth/refresh"), { method: "POST", credentials: "include" });
    if (!response.ok) throw new Error(`Pembaruan sesi gagal (status ${response.status})`);
    const { data } = (await response.json()) as { data: SignedInSession | null };
    if (data) applySession(data);
    else forgetSession(state.status === "signed-in");
  } catch (error) {
    // Not proof that the session ended: keep it, or say that the server is away.
    if (state.status !== "signed-in" && state.status !== "visitor") {
      update({ status: "unreachable", user: null, role: null, expired: false });
    }
    throw error;
  }
}

/** Finds out who this browser belongs to, or renews the access token. Runs once at a time. */
export function renewSession(): Promise<void> {
  renewal ??= oneTabAtATime(requestSession).finally(() => {
    renewal = null;
  });
  return renewal;
}

/** For a request the server answered with 401: a different token to try, or null. */
export async function replaceRejectedToken(rejected: string): Promise<string | null> {
  // Another request may have renewed it already.
  if (accessToken?.value === rejected) await renewSession();
  return accessToken && accessToken.value !== rejected ? accessToken.value : null;
}

/** A usable access token, or null for visitors. */
export async function getAccessToken(): Promise<string | null> {
  const unknown = state.status === "loading" || state.status === "unreachable";
  const runningOut = accessToken !== null && accessToken.expiresAt - RENEW_BEFORE_MS < Date.now();
  if (unknown || runningOut) await renewSession();
  return accessToken?.value ?? null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAuthState(): AuthState {
  return state;
}

/** Runs before anything renders for the new person. */
export function onIdentityChange(callback: () => void) {
  let epoch = state.epoch;
  return subscribe(() => {
    if (state.epoch === epoch) return;
    epoch = state.epoch;
    callback();
  });
}

export function useAuth(): AuthState {
  return useSyncExternalStore(subscribe, getAuthState);
}

/** Test helper: acts as `role` without a server. */
export function setAuthForTests(role: UserRole, user: Partial<SignedInUser> = {}) {
  accessToken = role === "public" ? null : { value: "test-token", expiresAt: Number.POSITIVE_INFINITY };
  const account = role === "public" ? null : { id: `${role}-test`, email: `${role}@contoh.go.id`, name: "Akun Uji", role, ...user };
  state = { status: account ? "signed-in" : "visitor", user: account, role, expired: false, epoch: state.epoch };
  for (const listener of listeners) listener();
}
