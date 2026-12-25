import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { reloadAfterRelease } from "../new-release";

const page = (script: string) => new Response(`<html><script type="module" src="${script}"></script></html>`);
const OWN = "/assets/index-Old_1.js";

describe("reloadAfterRelease", () => {
  const reload = vi.fn();
  beforeEach(() => {
    window.sessionStorage.clear();
    reload.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("starts again once when the server has another release", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => page("/assets/index-New-2.js")));
    await reloadAfterRelease(OWN, reload);
    await reloadAfterRelease(OWN, reload);
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each([
    ["the release is the same", async () => page(OWN)],
    ["there is no connection", async () => { throw new TypeError("Failed to fetch"); }],
    ["the server is being replaced", async () => new Response("502 Bad Gateway", { status: 502 })]
  ])("keeps the page when %s", async (_why, answer) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    await reloadAfterRelease(OWN, reload);
    expect(reload).not.toHaveBeenCalled();
  });
});
