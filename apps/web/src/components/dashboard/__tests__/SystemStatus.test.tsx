import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useSystemHealth } from "../../../hooks/useSystemHealth";
import { setAuthForTests } from "../../../lib/auth";
import { SystemStatus, describeSystemHealth } from "../SystemStatus";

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
    render(<SystemStatus onShowDetails={() => undefined} />);
    expect(screen.getByRole("status")).toHaveTextContent(label);
  });

  it("lists every check in the title", () => {
    setHealth(
      health("unhealthy", {
        database: { status: "unhealthy", error: "connection refused" },
        redis: { status: "healthy", latencyMs: 2.4 }
      })
    );
    render(<SystemStatus onShowDetails={() => undefined} />);
    const title = screen.getByRole("status").getAttribute("title") ?? "";
    expect(title).toContain("Sistem bermasalah");
    expect(title).toContain("Basis data: bermasalah");
    expect(title).toContain("Redis: normal (2 ms)");
  });

  it("shows unknown before data arrives", () => {
    setHealth(undefined);
    render(<SystemStatus onShowDetails={() => undefined} />);
    expect(screen.getByRole("status")).toHaveTextContent("Status tidak diketahui");
  });

  it("navigates to the details page from the button", async () => {
    setHealth(health("healthy"));
    const onShowDetails = vi.fn();
    render(<SystemStatus onShowDetails={onShowDetails} />);
    await userEvent.click(screen.getByRole("button", { name: "Lihat detail" }));
    expect(onShowDetails).toHaveBeenCalledTimes(1);
  });

  it("queries health only for viewer+ outside public mode", () => {
    setHealth(health("healthy"));
    const { unmount } = render(<SystemStatus onShowDetails={() => undefined} />);
    expect(mockedHealth).toHaveBeenLastCalledWith({ enabled: true });
    unmount();

    setAuthForTests("public");
    const second = render(<SystemStatus onShowDetails={() => undefined} />);
    expect(mockedHealth).toHaveBeenLastCalledWith({ enabled: false });
    // Stale cached data is ignored while disabled.
    expect(screen.getByRole("status")).toHaveTextContent("Status tidak diketahui");
    second.unmount();

    setAuthForTests("admin");
    config.appConfig.publicMode = true;
    render(<SystemStatus onShowDetails={() => undefined} />);
    expect(mockedHealth).toHaveBeenLastCalledWith({ enabled: false });
  });

  it("renders a dot-only button in compact mode", () => {
    setHealth(health("degraded"));
    render(<SystemStatus compact onShowDetails={() => undefined} />);
    const button = screen.getByRole("button", { name: "Sistem terdegradasi. Lihat detail" });
    expect(button).toHaveClass("h-11", "w-11");
    expect(button).toHaveAttribute("data-status", "degraded");
  });

  it("describes a missing payload as unknown", () => {
    expect(describeSystemHealth(undefined)).toBe("Status tidak diketahui");
  });
});
