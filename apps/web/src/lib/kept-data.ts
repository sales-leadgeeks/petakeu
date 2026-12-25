import { useSyncExternalStore } from "react";

import type { SignedInUser } from "./auth";

/**
 * The last answers of the server, kept on this device so that they can still be
 * read without a connection. Each person has a store of their own. It is gone
 * after signing out, when the session ends, or when someone else signs in.
 */

const PREFIX = "petakeu-data:";
const PERSON_KEY = "petakeu-last-person";
const SAVED_AT = "x-saved-at";
/** Another version of the app may expect answers of another shape. */
const RELEASE = "x-release";
/** Without contact for this long, nobody may read on. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ANSWERS = 80;
/** What people look at: figures and where they are. Never accounts, files or the audit trail. */
const KEPT = /\/(geo|analytics|regions|revenue-types|defisitwatch|rankfin|alerts|me|saved-views|meta)(\/|\?|$)/;

const storage = () => (typeof caches === "undefined" ? null : caches);
const storeOf = (userId: string | null) => `${PREFIX}${userId ?? "pengunjung"}`;

export const isKept = (url: string, method = "GET") => method.toUpperCase() === "GET" && KEPT.test(url.replace(/^https?:\/\/[^/]+/, "").replace(/^\/api(\/v1)?/, ""));

/** `stillTheirs` is asked again after writing: the person may have signed out meanwhile. */
export async function keepAnswer(userId: string | null, url: string, data: unknown, stillTheirs: () => boolean): Promise<void> {
  try {
    if (!stillTheirs()) return;
    const store = await storage()?.open(storeOf(userId));
    if (!store) return;
    const old = await store.keys();
    for (const request of old.slice(0, Math.max(0, old.length - MAX_ANSWERS))) await store.delete(request);
    // Deleted first, so that the order of the keys is the order of use.
    await store.delete(url);
    await store.put(url, new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json", [SAVED_AT]: String(Date.now()), [RELEASE]: __RELEASE__ } }));
    if (!stillTheirs()) await storage()?.delete(storeOf(userId));
  } catch {
    // A full disk or a private window: reading on without a connection is a convenience, not a promise.
  }
}

export async function keptAnswer(userId: string | null, url: string): Promise<{ data: unknown; savedAt: number } | null> {
  try {
    const answer = await storage()?.match(url, { cacheName: storeOf(userId) });
    const savedAt = Number(answer?.headers.get(SAVED_AT));
    return answer && answer.headers.get(RELEASE) === __RELEASE__ && Date.now() - savedAt < MAX_AGE_MS ? { data: await answer.json(), savedAt } : null;
  } catch {
    return null;
  }
}

/** Notes who uses this device, null for a visitor, and drops what everyone else left. */
export function rememberContact(user: SignedInUser | null): void {
  try {
    window.localStorage.setItem(PERSON_KEY, JSON.stringify({ user, seenAt: Date.now() }));
  } catch {
    // Without it the next start needs a connection.
  }
  void dropStores((name) => name !== storeOf(user?.id ?? null));
}

/** Who that was at the last contact with the server; null when there was none, or too long ago. */
export function lastContact(): { user: SignedInUser | null } | null {
  try {
    const last = JSON.parse(window.localStorage.getItem(PERSON_KEY) ?? "null") as { user: SignedInUser | null; seenAt: number } | null;
    if (last && Date.now() - last.seenAt < MAX_AGE_MS) return { user: last.user };
    // Too old to be shown is too old to lie around.
    if (last) {
      window.localStorage.removeItem(PERSON_KEY);
      void dropStores(() => true);
    }
    return null;
  } catch {
    return null;
  }
}

async function dropStores(which: (name: string) => boolean): Promise<void> {
  try {
    const names = (await storage()?.keys()) ?? [];
    await Promise.all(names.filter((name) => name.startsWith(PREFIX) && which(name)).map((name) => storage()?.delete(name)));
  } catch {
    // Private windows refuse this, and keep nothing.
  }
}

// ── What is on screen ────────────────────────────────────────────────────────

let oldest: number | null = null;
let timesKept = 0;
const listeners = new Set<() => void>();
function setOldest(next: number | null) {
  if (next === oldest) return;
  oldest = next;
  for (const listener of listeners) listener();
}

export const showsKept = (savedAt: number) => {
  timesKept += 1;
  setOldest(oldest === null ? savedAt : Math.min(oldest, savedAt));
};
export const showsLive = () => setOldest(null);
/** Runs `reload`; what is on screen is live afterwards, unless kept answers had to do again. */
export async function goingLive(reload: () => Promise<unknown>): Promise<void> {
  const before = timesKept;
  await reload();
  if (timesKept === before) showsLive();
}

/** When the oldest kept answer on screen was saved; null while everything is live. */
export function useKeptSince(): number | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => oldest
  );
}
