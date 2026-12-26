import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { setAuthForTests } from "../../../lib/auth";
import { renderWithProviders } from "../../../test/render";
import { Topbar } from "../Topbar";

import type { UserRole } from "../../../lib/auth";

vi.mock("../../../config/app", () => ({ appConfig: { publicMode: false, scenario: "normal" } }));
vi.mock("../../../hooks/useApprovals", () => ({ usePeriodLocks: () => ({ data: [] }) }));
vi.mock("../../../hooks/useFreshness", () => ({ useFreshness: () => ({ data: undefined }) }));
vi.mock("../../../hooks/useAnalytics", () => ({
  useMonthOverview: () => ({ data: undefined, isSuccess: false, isPlaceholderData: false })
}));

function renderTopbar(overrides: { role?: UserRole | null; onOpenCommandPalette?: () => void; initialEntries?: string[] } = {}) {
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
    />,
    { initialEntries: overrides.initialEntries }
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
    ["viewer", "Pengamat"],
    ["operator", "Operator"],
    ["admin", "Admin"]
  ] as const)("shows who is signed in, with the %s role as %s", async (role, label) => {
    setAuthForTests(role, { name: "Siti Rahma" });
    renderTopbar({ role });
    const trigger = screen.getByRole("button", { name: /^Menu akun SR Siti Rahma/ });
    expect(trigger).toHaveTextContent("SR");
    expect(trigger).toHaveTextContent(label);
    await userEvent.click(trigger);
    expect(screen.getByRole("menuitem", { name: "Profil & keamanan" })).toHaveAttribute("href", "/profile");
    expect(screen.getByRole("menuitem", { name: "Keluar" })).toBeInTheDocument();
  });

  it("offers visitors a sign-in link that leads back here", () => {
    setAuthForTests("public");
    renderTopbar({ role: "public", initialEntries: ["/about?period=2026-10"] });
    expect(screen.getByRole("link", { name: "Masuk" })).toHaveAttribute("href", "/login?next=%2Fabout%3Fperiod%3D2026-10");
  });
});
