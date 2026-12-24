import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";

import App from "../App";
import { setAuthForTests } from "../lib/auth";
import { ToastProvider } from "../hooks/useToast";

vi.mock("../hooks/usePeriods", () => ({
  usePeriods: () => ({ data: ["2026-08"], isSuccess: true, isError: false, status: "success", refetch: vi.fn() })
}));
vi.mock("../hooks/useTheme", () => ({ useTheme: () => ({ theme: "light", toggleTheme: vi.fn() }) }));
vi.mock("../components/dashboard/Topbar", () => ({ Topbar: () => <div data-testid="topbar" /> }));
vi.mock("../components/dashboard/Sidebar", () => ({
  Sidebar: ({ items, onSelect }: { items: Array<{ key: string; label: string }>; onSelect: (key: string) => void }) => (
    <nav>
      {items.map((item) => (
        <button key={item.key} type="button" onClick={() => onSelect(item.key)}>
          nav-{item.key}
        </button>
      ))}
    </nav>
  )
}));
vi.mock("../components/CommandPalette", () => ({ CommandPalette: () => null }));

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

vi.mock("../pages/MapRoute", () => ({ MapRoute: () => <LocationProbe /> }));
vi.mock("../pages/admin/ApprovalsPage", () => ({ ApprovalsPage: () => <LocationProbe /> }));

describe("App navigation", () => {
  beforeEach(() => setAuthForTests("admin"));

  it("drops page-local params when navigating from /admin/approvals to /map, keeping period and public", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/admin/approvals?status=pending&page=2&period=2026-08&public=1"]}>
          <ToastProvider>
            <App />
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByTestId("location")).toHaveTextContent("/admin/approvals?status=pending");

    await userEvent.click(screen.getAllByRole("button", { name: "nav-map" })[0]);

    const location = await screen.findByText(/^\/map/);
    const search = new URLSearchParams(location.textContent!.replace(/^\/map/, ""));
    expect(search.get("period")).toBe("2026-08");
    expect(search.get("public")).toBe("1");
    expect(search.has("status")).toBe(false);
    expect(search.has("page")).toBe(false);
  });
});
