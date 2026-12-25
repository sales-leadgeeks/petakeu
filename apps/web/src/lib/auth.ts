import { useSyncExternalStore } from "react";

import { buildUrl } from "../config/api";

import { lastContact, rememberContact } from "./kept-data";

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

/** The password was right, but a code has to follow. `setup` when an app must be connected first. */
export interface TwoFactorStep {
  twoFactor: { challenge: string; setup?: { secret: string; uri: string } };
}

export type SignInResult = SignedInSession | TwoFactorStep;

export interface AuthState {
  /**
   * `unreachable`: the server could not be asked who this is. `offline`: nor could it, but the last
   * person on this device may read on in what was kept for them.
   */
  status: "loading" | "signed-in" | "visitor" | "unreachable" | "offline";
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
const RENEW_TIMEOUT_MS = 10_000;
const CHANNEL = "petakeu-session";
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);

function update(next: Omit<AuthState, "epoch">) {
  const settledBefore = state.status === "signed-in" || state.status === "visitor" || state.status === "offline";
  const changed = settledBefore && (state.user?.id !== next.user?.id || state.role !== next.role);
  state = { ...next, epoch: changed ? state.epoch + 1 : state.epoch };
  for (const listener of listeners) listener();
}

function applySession(session: SignedInSession) {
  accessToken = { value: session.accessToken, expiresAt: Date.now() + session.expiresIn * 1000 };
  rememberContact(session.user);
  update({ status: "signed-in", user: session.user, role: session.user.role, expired: false });
}

function forgetSession(expired: boolean) {
  accessToken = null;
  rememberContact(null);
  update({ status: "visitor", user: null, role: "public", expired });
}

/** Signs in with the request `work` sends, unless the answer asks for a code first. Other tabs follow. */
export function signIn<Result extends SignInResult>(work: () => Promise<Result>): Promise<Result> {
  return exclusively(async () => {
    if (isSignOutPending()) await finishSignOut().catch(() => undefined);
    const result = await work();
    if ("accessToken" in result) {
      // Its cookie has replaced the one of the session before.
      setSignOutPending(false);
      applySession(result);
      channel?.postMessage(result.user.id);
    }
    return result;
  });
}

const SIGN_OUT_KEY = "petakeu-sign-out";
let signOutPending = false;
/** Remembered across reloads: the cookie of a session that somebody has left is still there. */
function setSignOutPending(pending: boolean) {
  signOutPending = pending;
  try {
    if (pending) window.localStorage.setItem(SIGN_OUT_KEY, "1");
    else window.localStorage.removeItem(SIGN_OUT_KEY);
  } catch {
    // Then this tab remembers it for itself.
  }
}
function isSignOutPending(): boolean {
  try {
    return signOutPending || window.localStorage.getItem(SIGN_OUT_KEY) !== null;
  } catch {
    return signOutPending;
  }
}

/** Tells the server about a sign-out that it has not heard of yet. */
async function finishSignOut(): Promise<void> {
  const response = await fetch(buildUrl("/auth/logout"), { method: "POST", credentials: "include", signal: AbortSignal.timeout(RENEW_TIMEOUT_MS) });
  if (response.status >= 500) throw new SessionCheckError();
  setSignOutPending(false);
}

/**
 * Leaves this device at once, also without a connection: nothing of the person
 * stays here. False when the server hears of it later, before anything else.
 */
export function leaveDevice(): Promise<boolean> {
  return exclusively(async () => {
    setSignOutPending(true);
    forgetSession(false);
    channel?.postMessage(null);
    return finishSignOut().then(() => true, () => false);
  });
}

/** Signs out with the request `work` sends, if that succeeds. Other tabs follow. */
export function signOut(work: () => Promise<void>): Promise<void> {
  return exclusively(async () => {
    await work();
    forgetSession(false);
    channel?.postMessage(null);
  });
}

/** After a change of the own name. An answer for whoever used this tab before is ignored. */
export function userChanged(user: SignedInUser) {
  if (state.user?.id === user.id) update({ status: "signed-in", user, role: user.role, expired: false });
}

if (channel) {
  channel.onmessage = (event: MessageEvent<string | null>) => {
    if (event.data === (state.user?.id ?? null)) return;
    if (event.data === null) forgetSession(false);
    else void renewSession().catch(() => undefined);
  };
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * One request about the session cookie at a time, in all tabs together. Each
 * replaces the cookie, so a slow renewal could otherwise undo a sign-in.
 * Browsers without the Locks API (pages without https) keep order per tab.
 */
function exclusively<T>(work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(CHANNEL, work) as Promise<T>;
  const result = queue.then(work, work);
  queue = result.catch(() => undefined);
  return result;
}

/** The server could not be asked. That says nothing about the session. */
export class SessionCheckError extends Error {
  constructor() {
    super("Tidak dapat terhubung ke server");
    this.name = "SessionCheckError";
  }
}

async function requestSession(): Promise<void> {
  try {
    if (isSignOutPending()) await finishSignOut();
    const response = await fetch(buildUrl("/auth/refresh"), {
      method: "POST",
      credentials: "include",
      // Other tabs wait for this one.
      signal: AbortSignal.timeout(RENEW_TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`Pembaruan sesi gagal (status ${response.status})`);
    const { data } = (await response.json()) as { data: SignedInSession | null };
    if (data) applySession(data);
    else forgetSession(state.status === "signed-in" || state.status === "offline");
  } catch {
    // Not proof that the session ended: keep it, or say that the server is away.
    if (state.status !== "signed-in" && state.status !== "visitor") {
      const last = lastContact();
      update(last ? { status: "offline", user: last.user, role: last.user?.role ?? "public", expired: false } : { status: "unreachable", user: null, role: null, expired: false });
    }
    throw new SessionCheckError();
  }
}

/** Finds out who this browser belongs to, or renews the access token. Runs once at a time. */
export function renewSession(): Promise<void> {
  renewal ??= exclusively(requestSession).finally(() => {
    renewal = null;
  });
  return renewal;
}

/** Whoever a request is sent for, and the proof. */
export interface Credentials {
  userId: string | null;
  token: string | null;
  /** The `epoch` in which it is sent. An answer that comes in another one is somebody else's. */
  epoch: number;
}

/** For a request the server answered with 401: a fresh token of the same person, or null. */
export async function replaceRejected({ userId, token }: Credentials): Promise<Credentials | null> {
  // Another request may have renewed it already.
  if (accessToken?.value === token) await renewSession();
  // Someone else may have signed in meanwhile; this request is not theirs to send.
  return accessToken && accessToken.value !== token && state.user?.id === userId ? { userId, token: accessToken.value, epoch: state.epoch } : null;
}

/** What to send requests with; without a token for visitors. */
export async function getCredentials(): Promise<Credentials> {
  const unknown = state.status === "loading" || state.status === "unreachable" || state.status === "offline";
  const runningOut = accessToken !== null && accessToken.expiresAt - RENEW_BEFORE_MS < Date.now();
  const sender = state.user?.id;
  if (unknown || runningOut) await renewSession();
  if (sender && state.user && state.user.id !== sender) {
    throw new Error("Akun lain sudah masuk di peramban ini, jadi permintaan tadi tidak dikirim. Periksa nama di pojok kanan atas");
  }
  return { userId: state.user?.id ?? null, token: accessToken?.value ?? null, epoch: state.epoch };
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
