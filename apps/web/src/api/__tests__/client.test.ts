import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiHttpError,
  ApiTimeoutError,
  apiClient,
  fetchWithTimeout
} from "../client";

describe("API error handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps HTTP status, message, and server details for JSON errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Baris telah berubah; muat ulang sebelum mengedit",
          details: { rowId: "row-1", revision: 4 }
        }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      )
    );

    const error = await apiClient.getFreshness().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiHttpError);
    expect((error as ApiHttpError).status).toBe(409);
    expect((error as ApiHttpError).message).toContain("Baris telah berubah");
    expect((error as ApiHttpError).details).toEqual({ rowId: "row-1", revision: 4 });
  });

  it("parses API errors through the client instead of throwing a plain Error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Upload is not ready", details: { status: "processing" } }), {
        status: 409,
        headers: { "Content-Type": "application/json" }
      })
    );

    await expect(apiClient.getUpload("upload-1")).rejects.toMatchObject({
      name: "ApiHttpError",
      status: 409,
      message: "Upload is not ready",
      details: { status: "processing" }
    });
  });

  it("keeps plain-text proxy failures useful", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Bad gateway", { status: 502, headers: { "Content-Type": "text/plain" } })
    );

    const error = await apiClient.getFreshness().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiHttpError);
    expect((error as ApiHttpError).status).toBe(502);
    expect((error as ApiHttpError).message).toBe("Bad gateway");
    expect((error as ApiHttpError).details).toBe("Bad gateway");
  });
});

describe("ApiTimeoutError", () => {
  it("initializes with default 408 status and custom timeoutMs", () => {
    const error = new ApiTimeoutError(15000);
    expect(error).toBeInstanceOf(ApiTimeoutError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ApiTimeoutError");
    expect(error.status).toBe(408);
    expect(error.timeoutMs).toBe(15000);
    expect(error.message).toContain("15 detik");
  });

  it("accepts custom error message", () => {
    const error = new ApiTimeoutError(5000, "Custom timeout message");
    expect(error.status).toBe(408);
    expect(error.timeoutMs).toBe(5000);
    expect(error.message).toBe("Custom timeout message");
  });
});

describe("fetchWithTimeout & apiClient timeout/abort resilience", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("executes successful fetch requests and attaches auth token when present", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "reg-1", name: "Aceh", code: "11", level: "province" }], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );

    const result = await apiClient.getRegions({ level: "province" });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Aceh");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0];
    const headers = init?.headers as Headers;
    expect(headers.get("Authorization")).toBe("Bearer test-token");
  });

  it("throws ApiTimeoutError when request duration exceeds timeout", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted", "AbortError"));
        });
      });
    });

    const timeoutMs = 50;
    const promise = fetchWithTimeout("http://localhost:3000/api/v1/test", { timeout: timeoutMs });

    await expect(promise).rejects.toBeInstanceOf(ApiTimeoutError);
    await expect(promise).rejects.toMatchObject({
      name: "ApiTimeoutError",
      status: 408,
      timeoutMs: 50
    });
  });

  it("also gives up on an answer that stops halfway", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"data":'));
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
        }
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
    });
    await expect(fetchWithTimeout("http://localhost:3000/api/v1/test", { timeout: 50 })).rejects.toBeInstanceOf(ApiTimeoutError);
  });

  it("apiClient methods respect custom timeout option", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted", "AbortError"));
        });
      });
    });

    const promise = apiClient.getChoropleth("2025-01", { timeout: 30 });
    await expect(promise).rejects.toBeInstanceOf(ApiTimeoutError);
  });

  it("throws caller AbortError when caller signal aborts before request", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("User aborted request", "AbortError"));

    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      if (init?.signal?.aborted) {
        return Promise.reject(new DOMException("The operation was aborted", "AbortError"));
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true })));
    });

    const promise = fetchWithTimeout("http://localhost:3000/api/v1/test", {
      signal: controller.signal
    });

    await expect(promise).rejects.toThrow();
    await expect(promise).rejects.not.toBeInstanceOf(ApiTimeoutError);
  });

  it("throws caller AbortError when caller aborts in-flight request", async () => {
    const controller = new AbortController();

    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted", "AbortError"));
        });
      });
    });

    const promise = fetchWithTimeout("http://localhost:3000/api/v1/test", {
      timeout: 10000,
      signal: controller.signal
    });

    setTimeout(() => {
      controller.abort();
    }, 20);

    await expect(promise).rejects.toMatchObject({
      name: "AbortError"
    });
    await expect(promise).rejects.not.toBeInstanceOf(ApiTimeoutError);
  });

  it("supports downloadUploadTemplate with custom options and returns blob", async () => {
    const sampleContent = "sample template content";
    const sampleBlob = new Blob([sampleContent], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(sampleContent, {
        status: 200,
        headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }
      })
    );

    const result = await apiClient.downloadUploadTemplate({ timeout: 5000 });
    expect(result).toBeInstanceOf(Blob);
    expect(result.size).toBe(sampleBlob.size);
  });

  it("exportAuditLogs requests the export URL with filters and an XLSX Accept header", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("PK", {
        status: 200,
        headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }
      })
    );

    const result = await apiClient.exportAuditLogs({ event: "upload.created", from: "2026-08-01T00:00:00.000Z" });

    expect(result).toBeInstanceOf(Blob);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/api/audit-logs/export");
    expect(parsed.searchParams.get("event")).toBe("upload.created");
    expect(parsed.searchParams.get("from")).toBe("2026-08-01T00:00:00.000Z");
    expect(parsed.searchParams.has("limit")).toBe(false);
    expect(new Headers(init.headers).get("Accept")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
  });

  it("exportAuditLogs throws ApiHttpError on failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "Content-Type": "application/json" } })
    );

    await expect(apiClient.exportAuditLogs({})).rejects.toMatchObject({ name: "ApiHttpError", status: 403 });
  });

  it("supports JSON post endpoints like createReport and createRegionAlias with options", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: { aliasId: "alias-1", alias: "Aceh Barat", regionId: "reg-1" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );

    const result = await apiClient.createRegionAlias(
      { alias: "Aceh Barat", regionId: "reg-1" },
      { timeout: 5000 }
    );
    expect(result.alias).toBe("Aceh Barat");
  });

  it("updateRegionAlias PATCHes the alias and unwraps { data }", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: { aliasId: "alias 1", alias: "Kota Sby", regionId: "reg-1", active: true } }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );

    const result = await apiClient.updateRegionAlias("alias 1", { alias: "Kota Sby" });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).pathname).toBe("/api/region-aliases/alias%201");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ alias: "Kota Sby" });
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(result).toMatchObject({ aliasId: "alias 1", alias: "Kota Sby" });
  });

  it("deactivateRegionAlias DELETEs the alias, unwraps { data } and surfaces 409/403 as ApiHttpError", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { aliasId: "a1", alias: "Surabaya", regionId: "reg-1", active: false } }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );

    const result = await apiClient.deactivateRegionAlias("a1");
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).pathname).toBe("/api/region-aliases/a1");
    expect(init.method).toBe("DELETE");
    expect(result.active).toBe(false);

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Peran Anda tidak memiliki izin" }), { status: 403, headers: { "Content-Type": "application/json" } })
    );
    await expect(apiClient.deactivateRegionAlias("a1")).rejects.toMatchObject({ name: "ApiHttpError", status: 403 });
  });

  it("listRegionAliases forwards the active filter as a query string", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } })
    );

    await apiClient.listRegionAliases({ query: "sura", active: true });
    await apiClient.listRegionAliases({});
    const first = new URL(String(fetchSpy.mock.calls[0][0]));
    const second = new URL(String(fetchSpy.mock.calls[1][0]));
    expect(first.searchParams.get("active")).toBe("true");
    expect(first.searchParams.get("query")).toBe("sura");
    expect(second.searchParams.has("active")).toBe(false);
  });
});

describe("map data endpoints", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockJson(body: unknown) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
    );
  }

  function requestedUrl(spy: ReturnType<typeof mockJson>, call = 0): URL {
    return new URL(String(spy.mock.calls[call][0]));
  }

  it("getPeriods unwraps the data envelope", async () => {
    const spy = mockJson({ data: ["2026-09", "2026-08"] });
    await expect(apiClient.getPeriods()).resolves.toEqual(["2026-09", "2026-08"]);
    expect(requestedUrl(spy).pathname).toMatch(/\/geo\/periods$/);
  });

  it("getChoropleth sends public=1 only when publicMode is requested", async () => {
    const spy = mockJson({ type: "FeatureCollection", features: [], metadata: {} });
    await apiClient.getChoropleth("2026-08", { publicMode: true });
    await apiClient.getChoropleth("2026-08", { timeout: 30 });

    const publicUrl = requestedUrl(spy, 0);
    expect(publicUrl.searchParams.get("period")).toBe("2026-08");
    expect(publicUrl.searchParams.get("public")).toBe("1");

    const privateUrl = requestedUrl(spy, 1);
    expect(privateUrl.searchParams.get("period")).toBe("2026-08");
    expect(privateUrl.searchParams.has("public")).toBe(false);
    expect(privateUrl.searchParams.has("publicMode")).toBe(false);
    expect(privateUrl.searchParams.has("timeout")).toBe(false);
  });

  it("getWatchlist and getLeague send periode, not period", async () => {
    const spy = mockJson({ data: [] });
    await expect(apiClient.getWatchlist("2026-08")).resolves.toEqual([]);
    await expect(apiClient.getLeague("2026-08")).resolves.toEqual([]);

    const watchlistUrl = requestedUrl(spy, 0);
    expect(watchlistUrl.pathname).toMatch(/\/defisitwatch\/watchlist$/);
    expect(watchlistUrl.searchParams.get("periode")).toBe("2026-08");
    expect(watchlistUrl.searchParams.has("period")).toBe(false);

    const leagueUrl = requestedUrl(spy, 1);
    expect(leagueUrl.pathname).toMatch(/\/rankfin\/league$/);
    expect(leagueUrl.searchParams.get("periode")).toBe("2026-08");
    expect(leagueUrl.searchParams.has("period")).toBe(false);
  });
});

describe("system health", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const healthy = {
    status: "healthy",
    checks: { database: { status: "healthy", latencyMs: 4 }, redis: { status: "healthy", latencyMs: 1 } },
    timestamp: "2026-11-01T08:00:00.000Z",
    uptime: 1234
  };

  it("calls /meta/health through the API base and unwraps { data } on 200", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: healthy }), { status: 200, headers: { "Content-Type": "application/json" } })
    );

    await expect(apiClient.getSystemHealth()).resolves.toEqual(healthy);
    const url = new URL(String(fetchSpy.mock.calls[0][0]));
    expect(url.pathname).toMatch(/\/meta\/health$/);
    expect(url.pathname).not.toMatch(/healthz/);
  });

  it("returns the parsed 503 body instead of throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            status: "unhealthy",
            checks: { database: { status: "unhealthy", error: "connection refused" }, redis: { status: "healthy" } },
            timestamp: "2026-11-01T08:00:00.000Z",
            uptime: 10
          }
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      )
    );

    await expect(apiClient.getSystemHealth()).resolves.toEqual({
      status: "unhealthy",
      checks: { database: { status: "unhealthy", error: "connection refused" }, redis: { status: "healthy" } },
      timestamp: "2026-11-01T08:00:00.000Z",
      uptime: 10
    });
  });

  it("maps network errors, 401/403 and unexpected bodies to unknown", async () => {
    const unknown = { status: "unknown", checks: {}, timestamp: null, uptime: null };
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    fetchSpy.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(apiClient.getSystemHealth()).resolves.toEqual(unknown);

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }));
    await expect(apiClient.getSystemHealth()).resolves.toEqual(unknown);

    fetchSpy.mockResolvedValueOnce(new Response("healthy\n", { status: 200, headers: { "Content-Type": "text/plain" } }));
    await expect(apiClient.getSystemHealth()).resolves.toEqual(unknown);
  });
});

describe("report templates", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates a template with POST /report-templates and unwraps { data }", async () => {
    const template = {
      id: "tpl-1",
      name: "Laporan Bulanan",
      description: null,
      layout: [{ id: "s1", type: "executive-summary", title: "Ringkasan Eksekutif" }],
      branding: { instansiName: "BPKAD", pejabatName: "Budi", pejabatNIP: "1980", includeAnnexes: true },
      isDefault: false,
      createdBy: "admin-1",
      createdAt: "2026-11-01T08:00:00.000Z",
      updatedAt: "2026-11-01T08:00:00.000Z"
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: template }), { status: 201, headers: { "Content-Type": "application/json" } })
    );

    const input = { name: template.name, description: template.description, layout: template.layout, branding: template.branding };
    await expect(apiClient.createReportTemplate(input as Parameters<typeof apiClient.createReportTemplate>[0])).resolves.toEqual(template);

    const [requestUrl, init] = fetchSpy.mock.calls[0];
    expect(new URL(String(requestUrl)).pathname).toMatch(/\/report-templates$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(input);
  });
});
