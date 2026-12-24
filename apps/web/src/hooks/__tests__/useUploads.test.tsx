import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../api/client";
import { createTestQueryClient } from "../../test/render";
import { UPLOADS_POLL_MS, useUploads } from "../useUploads";

import type { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { UploadRecord } from "../../types/upload";

const record: UploadRecord = {
  uploadId: "up-1",
  filename: "laporan.xlsx",
  mimetype: "text/csv",
  size: 10,
  status: "persisted",
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
  hash: "h",
  fileUrl: null,
  errorCount: 0,
  createdBy: "user-sub-1"
};

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("useUploads", () => {
  let client: QueryClient;

  beforeEach(() => {
    client = createTestQueryClient();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    client.clear();
  });

  it("fetches the upload list under the ['uploads'] key", async () => {
    const list = vi.spyOn(apiClient, "listUploads").mockResolvedValue([record]);
    const { result } = renderHook(() => useUploads(), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([record]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(["uploads"])).toEqual([record]);
  });

  it("polls every 15 s by default and not at all when polling is off", () => {
    expect(UPLOADS_POLL_MS).toBe(15_000);
    vi.spyOn(apiClient, "listUploads").mockResolvedValue([]);
    renderHook(() => useUploads(), { wrapper: wrapperFor(client) });
    const query = client.getQueryCache().find({ queryKey: ["uploads"] });
    const intervals = query?.observers.map((observer) => observer.options.refetchInterval);
    expect(intervals).toEqual([15_000]);

    const other = createTestQueryClient();
    renderHook(() => useUploads({ poll: false }), { wrapper: wrapperFor(other) });
    expect(other.getQueryCache().find({ queryKey: ["uploads"] })?.observers.map((observer) => observer.options.refetchInterval)).toEqual([false]);
    other.clear();
  });

  it("does not fetch or poll when disabled", () => {
    const list = vi.spyOn(apiClient, "listUploads").mockResolvedValue([]);
    const { result } = renderHook(() => useUploads({ enabled: false }), { wrapper: wrapperFor(client) });
    expect(result.current.fetchStatus).toBe("idle");
    expect(list).not.toHaveBeenCalled();
    expect(client.getQueryCache().find({ queryKey: ["uploads"] })?.observers.map((observer) => observer.options.refetchInterval)).toEqual([false]);
  });
});
