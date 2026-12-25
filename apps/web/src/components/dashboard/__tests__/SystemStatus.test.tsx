import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useSystemHealth } from "../../../hooks/useSystemHealth";
import { setAuthForTests } from "../../../lib/auth";
import { SystemStatus } from "../SystemStatus";

import type { SystemHealth } from "../../../types/meta";

const config = vi.hoisted(() => ({ appConfig: { publicMode: false, scenario: "normal" } }));
vi.mock("../../../config/app", () => config);
vi.mock("../../../hooks/useSystemHealth", () => ({ useSystemHealth: vi.fn() }));

const mockedHealth = vi.mocked(useSystemHealth);

function health(status: SystemHealth["status"], checks: SystemHealth["checks"] = {}): SystemHealth {
  return { status, checks, timestamp: "2026-11-01T08:00:00.000Z", uptime: 10 };
}

function setHealth(data: SystemHealth | undefined) {
  mockedHealth.mockReturnValue({ data } as ReturnType<typeof useSystemHealth>);
}

describe("SystemStatus", () => {
  beforeEach(() => {
    config.appConfig.publicMode = false;
    setAuthForTests("viewer");
    mockedHealth.mockReset();
  });

  it.each([
    ["healthy", "Sistem normal"],
    ["degraded", "Sistem terdegradasi"],
    ["unhealthy", "Sistem bermasalah"],
    ["unknown", "Status tidak diketahui"]
  ] as const)("labels %s as %s", (status, label) => {
    setHealth(health(status));
    render(<SystemStatus />);
    expect(screen.getByRole("status")).toHaveTextContent(label);
  });

  it("shows every part when asked, and what it means when one is away", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    setHealth(
      health("unhealthy", {
        database: { status: "unhealthy", error: "connection refused" },
        redis: { status: "healthy", latencyMs: 2.4 }
      })
    );
    render(<SystemStatus />);
    await userEvent.click(screen.getByRole("button", { name: "Lihat detail" }));
    const details = within(screen.getByRole("dialog", { name: "Kesehatan sistem" }));
    expect(details.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Basis data: bermasalahAngka tidak dapat dimuat atau disimpan.", "Redis: normal (2 ms)"]);
    // Causes are for the log, not for readers.
    expect(details.queryByText(/refused/)).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("shows unknown before data arrives", () => {
    setHealth(undefined);
    render(<SystemStatus />);
    expect(screen.getByRole("status")).toHaveTextContent("Status tidak diketahui");
  });

  it("queries health only for viewer+ outside public mode", () => {
    setHealth(health("healthy"));
    const { unmount } = render(<SystemStatus />);
    expect(mockedHealth).toHaveBeenLastCalledWith({ enabled: true });
    unmount();

    setAuthForTests("public");
    const second = render(<SystemStatus />);
    expect(mockedHealth).toHaveBeenLastCalledWith({ enabled: false });
    // Stale cached data is ignored while disabled.
    expect(screen.getByRole("status")).toHaveTextContent("Status tidak diketahui");
    second.unmount();

    setAuthForTests("admin");
    config.appConfig.publicMode = true;
    render(<SystemStatus />);
    expect(mockedHealth).toHaveBeenLastCalledWith({ enabled: false });
  });

  it("renders a dot-only button in compact mode", () => {
    setHealth(health("degraded"));
    render(<SystemStatus compact />);
    const button = screen.getByRole("button", { name: "Sistem terdegradasi. Lihat detail" });
    expect(button).toHaveClass("h-11", "w-11");
    expect(button).toHaveAttribute("data-status", "degraded");
  });
});
