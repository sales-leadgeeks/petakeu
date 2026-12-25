import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { render, screen } from "@testing-library/react";
import { Info, Map as MapIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import { Sidebar, type SidebarItem } from "../Sidebar";

vi.mock("../../../config/app", () => ({ appConfig: { publicMode: false, scenario: "normal" } }));
vi.mock("../../../hooks/useSystemHealth", () => ({
  useSystemHealth: () => ({
    data: { status: "healthy", checks: { database: { status: "healthy", latencyMs: 4 } }, timestamp: null, uptime: null }
  })
}));

const items: SidebarItem[] = [
  { key: "map", label: "Peta Panas", icon: MapIcon, section: "analysis" },
  { key: "about", label: "Tentang Petakeu", icon: Info, section: "tools" }
];

function renderSidebar(collapsed = false, onSelect = vi.fn()) {
  render(
    <Sidebar items={items} activeKey="map" onSelect={onSelect} collapsed={collapsed} onCollapsedChange={() => undefined} />
  );
  return onSelect;
}

describe("Sidebar", () => {
  it("shows the live system status label instead of the static check button", () => {
    renderSidebar();
    expect(screen.getByRole("status")).toHaveTextContent("Sistem normal");
    expect(screen.queryByText("Cek Status Sistem")).not.toBeInTheDocument();
  });

  it("keeps a dot-only status when collapsed", () => {
    renderSidebar(true);
    expect(screen.getByRole("button", { name: "Sistem normal. Lihat detail" })).toBeInTheDocument();
  });

  it("has no background of its own, so that the ground of the app shows in both themes", () => {
    const { container } = render(
      <Sidebar items={items} activeKey="map" onSelect={() => undefined} collapsed={false} onCollapsedChange={() => undefined} />
    );
    const aside = container.querySelector("aside");
    expect(aside?.className).not.toMatch(/\bbg-/);
    expect(aside).toHaveClass("text-(--ink)");
  });
});

describe("dark-mode tokens (global.css)", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles/global.css"), "utf8");
  const darkBlock = /\n\.dark \{([^}]*)\}/.exec(css)?.[1] ?? "";

  it.each([
    "--color-chart-grid",
    "--color-chart-axis",
    "--color-chart-axis-strong",
    "--color-chart-tooltip-border",
    "--color-chart-actual",
    "--color-chart-target",
    "--color-brand-primary",
    "--color-brand-primary-hover",
    "--color-brand-primary-active",
    "--color-brand-secondary"
  ])("overrides %s in the .dark block", (token) => {
    expect(darkBlock).toMatch(new RegExp(`${token}:\\s*#[0-9a-f]{6};`, "i"));
  });

  it("keeps the class-based dark variant", () => {
    expect(css).toContain("@custom-variant dark (&:where(.dark, .dark *));");
  });
});
