import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../../../test/render";
import { Topbar } from "../Topbar";

import type { UserRole } from "../../../lib/auth";

vi.mock("../../../config/app", () => ({ appConfig: { publicMode: false, scenario: "normal" } }));
vi.mock("../../../hooks/useApprovals", () => ({ usePeriodLocks: () => ({ data: [] }) }));
vi.mock("../../../hooks/useFreshness", () => ({ useFreshness: () => ({ data: undefined }) }));
vi.mock("../../../hooks/useAnalytics", () => ({
  useMonthOverview: () => ({ data: undefined, isSuccess: false, isPlaceholderData: false })
}));

function renderTopbar(overrides: { role?: UserRole | null; onOpenCommandPalette?: () => void } = {}) {
  return renderWithProviders(
    <Topbar
      period="2026-10"
      periods={["2026-10"]}
      role={overrides.role ?? "viewer"}
      onPeriodChange={() => undefined}
      onToggleSidebar={() => undefined}
      isMobileSidebarOpen={false}
      onOpenCommandPalette={overrides.onOpenCommandPalette ?? (() => undefined)}
      theme="light"
      onToggleTheme={() => undefined}
    />
  );
}

describe("Topbar", () => {
  it("adds a mobile-only search button that opens the command palette", async () => {
    const onOpen = vi.fn();
    renderTopbar({ onOpenCommandPalette: onOpen });
    const button = screen.getByRole("button", { name: "Cari wilayah atau halaman" });
    expect(button).toHaveClass("sm:hidden");
    await userEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("keeps the desktop search field", () => {
    renderTopbar();
    const field = screen.getByRole("button", { name: /Cari Wilayah \/ Provinsi/ });
    expect(field.parentElement).toHaveClass("hidden", "sm:flex");
  });

  it("gives the three icon-only buttons a 44px touch target", () => {
    renderTopbar();
    for (const name of ["Buka navigasi", "Cari wilayah atau halaman", "Tema Terang"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("h-11", "w-11");
    }
  });

  it("explains the keyboard shortcut on the kbd hint", () => {
    renderTopbar();
    expect(screen.getByText("⌘K")).toHaveAttribute("title", "Ctrl+K / ⌘K");
  });

  it.each([
    ["public", "Publik"],
    ["viewer", "Pengamat"],
    ["operator", "Operator"],
    ["admin", "Admin"]
  ] as const)("labels the %s role as %s", (role, label) => {
    renderTopbar({ role });
    expect(screen.getByText(`Peran: ${label}`)).toBeInTheDocument();
  });
});
