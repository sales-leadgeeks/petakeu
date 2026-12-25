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
  /** The token that the next request would carry. */
  const token = async () => (await auth.getCredentials()).token;
  const signIn = (value: SignedInSession) => auth.signIn(async () => value);
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(async () => {
    window.localStorage.clear();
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
    expect(await Promise.all([token(), token(), token()])).toEqual(["t-1", "t-1", "t-1"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(auth.getAuthState()).toMatchObject({ status: "signed-in", role: "viewer", epoch: 0 });
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("t-1");
  });

  it("treats no session as a visitor, without calling it an expired one", async () => {
    fetchMock.mockResolvedValue(answer(null));
    expect(await token()).toBeNull();
    expect(auth.getAuthState()).toMatchObject({ status: "visitor", role: "public", expired: false });
  });

  it("does not mistake an unreachable server for a signed-out person, and tries again", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(token()).rejects.toThrow("Tidak dapat terhubung ke server");
    expect(auth.getAuthState()).toMatchObject({ status: "unreachable", role: null });
    fetchMock.mockResolvedValueOnce(answer(session("t-1")));
    expect(await token()).toBe("t-1");
    fetchMock.mockResolvedValueOnce(new Response("", { status: 502 }));
    await expect(auth.renewSession()).rejects.toThrow();
    expect(auth.getAuthState()).toMatchObject({ status: "signed-in", role: "viewer" });
  });

  it("renews a token shortly before it runs out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchMock.mockImplementationOnce(async () => answer(session("t-1"))).mockImplementationOnce(async () => answer(session("t-2")));
    expect(await token()).toBe("t-1");
    vi.setSystemTime(Date.now() + 560_000);
    expect(await token()).toBe("t-1");
    vi.setSystemTime(Date.now() + 20_000);
    expect(await token()).toBe("t-2");
    expect(auth.getAuthState().epoch).toBe(0);
  });

  it("renews a rejected token once for all requests that carried it", async () => {
    const fresh = { userId: "u-1", token: "t-2", epoch: 0 };
    await signIn(session("t-1"));
    fetchMock.mockImplementation(async () => answer(session("t-2")));
    expect(await Promise.all([auth.replaceRejected({ userId: "u-1", token: "t-1", epoch: 0 }), auth.replaceRejected({ userId: "u-1", token: "t-1", epoch: 0 })])).toEqual([fresh, fresh]);
    expect(await auth.replaceRejected({ userId: "u-1", token: "t-1", epoch: 0 })).toEqual(fresh);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a session that ended by itself, and starts afresh for the next person", async () => {
    const forget = vi.fn();
    auth.onIdentityChange(forget);
    await signIn(session("t-1"));
    fetchMock.mockResolvedValueOnce(answer(null));
    expect(await auth.replaceRejected({ userId: "u-1", token: "t-1", epoch: 0 })).toBeNull();
    expect(auth.getAuthState()).toMatchObject({ status: "visitor", expired: true });
    expect(forget).toHaveBeenCalledTimes(1);
    await signIn(session("t-9", { id: "u-2", role: "admin" }));
    expect(auth.getAuthState()).toMatchObject({ role: "admin", expired: false });
    expect(forget).toHaveBeenCalledTimes(2);
  });

  it("does not send one person's request again as someone else", async () => {
    await signIn(session("t-1"));
    fetchMock.mockResolvedValueOnce(answer(session("t-2", { id: "u-2" })));
    expect(await auth.replaceRejected({ userId: "u-1", token: "t-1", epoch: 0 })).toBeNull();
    auth.userChanged({ ...session("t-1").user, name: "Nama Orang Lain" });
    expect(auth.getAuthState().user).toMatchObject({ id: "u-2", name: "Siti" });
  });

  it("does not send what one person started as whoever signed in meanwhile", async () => {
    await signIn(session("t-1", {}, 1));
    fetchMock.mockResolvedValueOnce(answer(session("t-2", { id: "u-2" })));
    await expect(auth.getCredentials()).rejects.toThrow("Akun lain sudah masuk");
    // What the new person does next is theirs.
    expect(await auth.getCredentials()).toEqual({ userId: "u-2", token: "t-2", epoch: 1 });
  });

  it("lets a slow renewal finish before signing in, so that it cannot undo it", async () => {
    let answerRenewal: (response: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answerRenewal = resolve)));
    const renewal = auth.renewSession();
    const login = vi.fn(async () => session("t-9", { id: "u-9" }));
    const signingIn = auth.signIn(login);
    await Promise.resolve();
    expect(login).not.toHaveBeenCalled();
    answerRenewal(answer(null));
    await Promise.all([renewal, signingIn]);
    expect(auth.getAuthState()).toMatchObject({ status: "signed-in", user: { id: "u-9" } });
  });

  describe("leaving a device", () => {
    const asked = () => fetchMock.mock.calls.map(([url]) => new URL(String(url), "http://localhost").pathname.replace("/api", ""));

    it("clears it at once, also when the server cannot be told", async () => {
      await signIn(session("t-1"));
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      expect(await auth.leaveDevice()).toBe(false);
      expect(auth.getAuthState()).toMatchObject({ status: "visitor", user: null, epoch: 1 });
      expect(JSON.stringify({ ...localStorage })).not.toContain("siti@contoh.go.id");
      // After a reload the cookie of the session is still there. The server must hear of the sign-out before it is used.
      vi.resetModules();
      auth = await import("../auth");
      await expect(auth.renewSession()).rejects.toThrow();
      fetchMock.mockReset().mockImplementation(async (url) => (String(url).includes("/auth/logout") ? new Response(null, { status: 204 }) : answer(null)));
      await auth.renewSession();
      expect(asked()).toEqual(["/auth/logout", "/auth/refresh"]);
      await auth.renewSession();
      expect(asked().slice(2)).toEqual(["/auth/refresh"]);
    });

    it("tells the server right away when it can, and lets the next person in", async () => {
      await signIn(session("t-1"));
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
      expect(await auth.leaveDevice()).toBe(true);
      expect(asked()).toEqual(["/auth/logout"]);
      fetchMock.mockResolvedValue(new Response("", { status: 503 }));
      await signIn(session("t-9", { id: "u-9" }));
      expect(await auth.leaveDevice()).toBe(false);
      await signIn(session("t-8", { id: "u-8" }));
      fetchMock.mockReset().mockResolvedValue(answer(session("t-8b", { id: "u-8" })));
      await auth.renewSession();
      expect(asked()).toEqual(["/auth/refresh"]);
    });
  });

  describe("without a connection", () => {
    const start = async () => {
      vi.resetModules();
      auth = await import("../auth");
      await expect(auth.renewSession()).rejects.toThrow();
      return auth.getAuthState();
    };

    it("lets the last person on this device read on, until the server says otherwise", async () => {
      await signIn(session("t-1"));
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      expect(await start()).toMatchObject({ status: "offline", role: "viewer", user: { id: "u-1" } });
      // Nothing can be sent in their name.
      await expect(auth.getCredentials()).rejects.toThrow();
      fetchMock.mockResolvedValue(answer(null));
      await auth.renewSession();
      expect(auth.getAuthState()).toMatchObject({ status: "visitor", expired: true, epoch: 1 });
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      expect(await start()).toMatchObject({ status: "offline", role: "public", user: null });
    });

    it("forgets who that was after a week, and after signing out", async () => {
      await signIn(session("t-1"));
      vi.useFakeTimers({ now: Date.now() + 8 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      expect(await start()).toMatchObject({ status: "unreachable", user: null });
      vi.useRealTimers();
      await signIn(session("t-2"));
      await auth.signOut(async () => undefined);
      expect(await start()).toMatchObject({ status: "offline", role: "public", user: null });
    });
  });

  it("gives up on a renewal that never ends", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort(new DOMException("", "TimeoutError")));
    fetchMock.mockImplementation(async (_input, init) => {
      init?.signal?.throwIfAborted();
      return answer(null);
    });
    await expect(auth.renewSession()).rejects.toThrow();
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(auth.getAuthState().status).toBe("unreachable");
  });

  it("follows other tabs: signing out, and someone else signing in", async () => {
    await signIn(session("t-1"));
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
