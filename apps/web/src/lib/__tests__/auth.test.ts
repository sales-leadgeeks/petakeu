import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SignedInSession } from "../auth";

type AuthModule = typeof import("../auth");

const session = (token: string, overrides: Partial<SignedInSession["user"]> = {}, expiresIn = 600): SignedInSession => ({
  accessToken: token,
  expiresIn,
  user: { id: "u-1", email: "siti@contoh.go.id", name: "Siti", role: "viewer", ...overrides }
});

const answer = (data: SignedInSession | null) => new Response(JSON.stringify({ data }), { status: 200 });

/** Tabs of one browser. jsdom cannot dispatch the messages of Node's own BroadcastChannel. */
class FakeChannel {
  static open = new Set<FakeChannel>();
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor() {
    FakeChannel.open.add(this);
  }

  postMessage(data: unknown) {
    for (const channel of FakeChannel.open) {
      if (channel !== this) queueMicrotask(() => channel.onmessage?.({ data }));
    }
  }
}

describe("session store", () => {
  let auth: AuthModule;
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal("BroadcastChannel", FakeChannel);
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    auth = await import("../auth");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    FakeChannel.open.clear();
  });

  it("asks the server once who this is, however many requests wait for it", async () => {
    fetchMock.mockImplementation(async () => answer(session("t-1")));
    expect(auth.getAuthState()).toMatchObject({ status: "loading", role: null });
    expect(await Promise.all([auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken()])).toEqual(["t-1", "t-1", "t-1"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(auth.getAuthState()).toMatchObject({ status: "signed-in", role: "viewer", epoch: 0 });
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("t-1");
  });

  it("treats no session as a visitor, without calling it an expired one", async () => {
    fetchMock.mockResolvedValue(answer(null));
    expect(await auth.getAccessToken()).toBeNull();
    expect(auth.getAuthState()).toMatchObject({ status: "visitor", role: "public", expired: false });
  });

  it("does not mistake an unreachable server for a signed-out person, and tries again", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(auth.getAccessToken()).rejects.toThrow("Failed to fetch");
    expect(auth.getAuthState()).toMatchObject({ status: "unreachable", role: null });
    fetchMock.mockResolvedValueOnce(answer(session("t-1")));
    expect(await auth.getAccessToken()).toBe("t-1");
    fetchMock.mockResolvedValueOnce(new Response("", { status: 502 }));
    await expect(auth.renewSession()).rejects.toThrow();
    expect(auth.getAuthState()).toMatchObject({ status: "signed-in", role: "viewer" });
  });

  it("renews a token shortly before it runs out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchMock.mockImplementationOnce(async () => answer(session("t-1"))).mockImplementationOnce(async () => answer(session("t-2")));
    expect(await auth.getAccessToken()).toBe("t-1");
    vi.setSystemTime(Date.now() + 560_000);
    expect(await auth.getAccessToken()).toBe("t-1");
    vi.setSystemTime(Date.now() + 20_000);
    expect(await auth.getAccessToken()).toBe("t-2");
    expect(auth.getAuthState().epoch).toBe(0);
  });

  it("renews a rejected token once for all requests that carried it", async () => {
    auth.signedIn(session("t-1"));
    fetchMock.mockImplementation(async () => answer(session("t-2")));
    expect(await Promise.all([auth.replaceRejectedToken("t-1"), auth.replaceRejectedToken("t-1")])).toEqual(["t-2", "t-2"]);
    expect(await auth.replaceRejectedToken("t-1")).toBe("t-2");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a session that ended by itself, and starts afresh for the next person", async () => {
    const forget = vi.fn();
    auth.onIdentityChange(forget);
    auth.signedIn(session("t-1"));
    fetchMock.mockResolvedValueOnce(answer(null));
    expect(await auth.replaceRejectedToken("t-1")).toBeNull();
    expect(auth.getAuthState()).toMatchObject({ status: "visitor", expired: true });
    expect(forget).toHaveBeenCalledTimes(1);
    auth.signedIn(session("t-9", { id: "u-2", role: "admin" }));
    expect(auth.getAuthState()).toMatchObject({ role: "admin", expired: false });
    expect(forget).toHaveBeenCalledTimes(2);
  });

  it("follows other tabs: signing out, and someone else signing in", async () => {
    auth.signedIn(session("t-1"));
    const otherTab = new FakeChannel();
    fetchMock.mockResolvedValueOnce(answer(session("t-2", { id: "u-2", name: "Budi" })));
    otherTab.postMessage("u-2");
    await vi.waitFor(() => expect(auth.getAuthState().user?.name).toBe("Budi"));
    otherTab.postMessage("u-2");
    otherTab.postMessage(null);
    await vi.waitFor(() => expect(auth.getAuthState().status).toBe("visitor"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
