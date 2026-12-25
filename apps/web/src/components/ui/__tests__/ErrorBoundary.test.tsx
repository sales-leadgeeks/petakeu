import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiHttpError } from "../../../api/client";
import { reportError, resetErrorReports, watchErrors } from "../../../lib/client-errors";
import { ErrorBoundary } from "../ErrorBoundary";

function Broken(): never {
  throw new Error("Cannot read properties of undefined (reading 'kpis')");
}

describe("when a page breaks", () => {
  const fetchMock = vi.fn<typeof fetch>();
  const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as { message: string; path: string });

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    resetErrorReports();
    watchErrors();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("says so in words, keeps the rest, and tells the server once", () => {
    window.history.pushState({}, "", "/analytics?email=siti@contoh.go.id#token=rahasia");
    render(<><nav>Menu</nav><ErrorBoundary><Broken /></ErrorBoundary><ErrorBoundary><Broken /></ErrorBoundary></>);
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("Halaman ini tidak dapat ditampilkan");
    expect(screen.getByText("Menu")).toBeInTheDocument();
    expect(sent()).toMatchObject([{ message: "Cannot read properties of undefined (reading 'kpis')", path: "/analytics" }]);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toMatch(/siti|rahasia/);
    window.history.pushState({}, "", "/");
  });

  it("does not report what the page tells people itself, and stops after a few", () => {
    reportError(new ApiHttpError(403, "Tidak boleh", null));
    reportError(new TypeError("Failed to fetch"));
    reportError(new DOMException("Aborted", "AbortError"));
    expect(sent()).toEqual([]);
    for (let n = 0; n < 30; n += 1) reportError(new Error(`Kesalahan ${n}`));
    expect(sent()).toHaveLength(10);
  });
});
