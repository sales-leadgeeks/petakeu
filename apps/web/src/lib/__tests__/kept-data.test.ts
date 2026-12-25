import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../api/client";
import { getAuthState, signIn, signOut } from "../auth";
import { goingLive, isKept, keepAnswer, keptAnswer, showsKept, showsLive, useKeptSince } from "../kept-data";

import type { SignedInSession } from "../auth";

/** Enough of the Cache API for what the store does with it; jsdom has none. */
class FakeCaches {
  stores = new Map<string, Map<string, Response>>();

  async open(name: string) {
    const store = this.stores.get(name) ?? new Map<string, Response>();
    this.stores.set(name, store);
    return {
      keys: async () => [...store.keys()],
      delete: async (url: string) => store.delete(url),
      put: async (url: string, response: Response) => void store.set(url, response)
    };
  }
  keys = async () => [...this.stores.keys()];
  delete = async (name: string) => this.stores.delete(name);
  match = async (url: string, { cacheName }: { cacheName: string }) => this.stores.get(cacheName)?.get(url)?.clone();
}

const person = (id: string): SignedInSession => ({ accessToken: `t-${id}`, expiresIn: 600, user: { id, email: `${id}@contoh.go.id`, name: id, role: "viewer" } });
const json = (data: unknown) => new Response(JSON.stringify({ data }), { headers: { "Content-Type": "application/json" } });

describe("kept answers", () => {
  let kept: FakeCaches;
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  beforeEach(async () => {
    kept = new FakeCaches();
    vi.stubGlobal("caches", kept);
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    await signIn(async () => person("ani"));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("are figures only: no accounts, files, uploads or audit trail", () => {
    for (const path of ["/geo/choropleth?period=2026-01", "/analytics/overview?x=1", "/me", "/api/v1/regions"]) expect(isKept(`http://localhost/api${path.replace("/api", "")}`), path).toBe(true);
    for (const path of ["/users", "/reports/1/file", "/uploads", "/audit-logs", "/metrics", "/auth/refresh", "/report-templates"]) expect(isKept(`http://localhost/api${path}`), path).toBe(false);
    expect(isKept("http://localhost/api/analytics/targets", "POST")).toBe(false);
  });

  it("take over when the server cannot be reached, for the person they were made for", async () => {
    fetchMock.mockImplementation(async () => json(["2026-01"]));
    await expect(apiClient.getPeriods()).resolves.toEqual(["2026-01"]);
    await settle();
    for (const failure of [async () => Promise.reject(new TypeError("Failed to fetch")), async () => new Response("", { status: 502 })]) {
      fetchMock.mockImplementation(failure as typeof fetch);
      await expect(apiClient.getPeriods()).resolves.toEqual(["2026-01"]);
    }
    // A refusal is an answer.
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: "Tidak boleh" }), { status: 403 }));
    await expect(apiClient.getPeriods()).rejects.toThrow("Tidak boleh");

    await signIn(async () => person("budi"));
    await settle();
    expect([...kept.stores.keys()]).toEqual([]);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(apiClient.getPeriods()).rejects.toThrow();
  });

  it("are gone after signing out, also those that were still being written", async () => {
    await keepAnswer("ani", "http://localhost/api/geo/periods", { data: [1] }, () => true);
    expect(await keptAnswer("ani", "http://localhost/api/geo/periods")).toMatchObject({ data: { data: [1] } });
    const { epoch } = getAuthState();
    await signOut(async () => undefined);
    await keepAnswer("ani", "http://localhost/api/geo/late", { data: [2] }, () => getAuthState().epoch === epoch);
    await settle();
    expect([...kept.stores.keys()]).toEqual([]);
  });

  it("do not include an answer that arrives after its owner has left, for them or for whoever is next", async () => {
    let arrive!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
    for (const leave of [() => signOut(async () => undefined), () => signIn(async () => person("budi"))]) {
      await signIn(async () => person("ani"));
      const asked = apiClient.getPeriods();
      await vi.waitFor(() => expect(arrive).toBeDefined());
      await leave();
      arrive(json(["rahasia Ani"]));
      await asked;
      await settle();
      expect([...kept.stores.keys()]).toEqual([]);
      arrive = undefined as never;
    }
  });

  it("are not shown to whoever signs in while the server does not answer", async () => {
    await keepAnswer("budi", "http://localhost/api/geo/periods", { data: ["Budi"] }, () => true);
    let fail!: (error: Error) => void;
    fetchMock.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    const asked = apiClient.getPeriods();
    await vi.waitFor(() => expect(fail).toBeDefined());
    await signIn(async () => person("budi"));
    await keepAnswer("budi", "http://localhost/api/geo/periods", { data: ["Budi"] }, () => true);
    fail(new TypeError("Failed to fetch"));
    await expect(asked).rejects.toThrow();
  });

  it("are not read by another version of the app", async () => {
    await keepAnswer("ani", "http://localhost/api/geo/periods", { data: [1] }, () => true);
    const store = kept.stores.get("petakeu-data:ani")!;
    for (const [url, response] of store) store.set(url, new Response(response.body, { headers: { "x-saved-at": response.headers.get("x-saved-at")!, "x-release": "another" } }));
    expect(await keptAnswer("ani", "http://localhost/api/geo/periods")).toBeNull();
  });

  it("are called old until the new ones are there", async () => {
    const { result } = renderHook(() => useKeptSince());
    act(() => showsKept(1000));
    await act(() => goingLive(async () => { expect(result.current).toBe(1000); }));
    expect(result.current).toBeNull();
    act(() => showsKept(1000));
    await act(() => goingLive(async () => showsKept(2000)));
    expect(result.current).toBe(1000);
    act(() => showsLive());
  });

  it("are limited in number and in age", async () => {
    for (let n = 0; n < 90; n += 1) await keepAnswer("ani", `http://localhost/api/geo/${n}`, n, () => true);
    expect(kept.stores.get("petakeu-data:ani")!.size).toBeLessThanOrEqual(81);
    expect(await keptAnswer("ani", "http://localhost/api/geo/0")).toBeNull();
    expect(await keptAnswer("ani", "http://localhost/api/geo/89")).toMatchObject({ data: 89 });
    vi.useFakeTimers({ now: Date.now() + 8 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    expect(await keptAnswer("ani", "http://localhost/api/geo/89")).toBeNull();
    vi.useRealTimers();
  });
});
