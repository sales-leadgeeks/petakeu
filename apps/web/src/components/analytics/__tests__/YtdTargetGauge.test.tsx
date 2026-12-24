import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { YtdTargetGauge } from "../YtdTargetGauge";

describe("YtdTargetGauge", () => {
  it("shows the achievement and totals the server computed", () => {
    render(<YtdTargetGauge yearToDate={{ from: "2025-01", to: "2025-03", totalActual: 200, totalTarget: 600, achievementPercentage: 33.33 }} />);
    expect(screen.getByTestId("ytd-gauge-value")).toHaveTextContent("33,3%");
    expect(screen.getByText(/Jan 2025–Mar 2025/)).toBeInTheDocument();
    expect(screen.getByText("Realisasi tahun berjalan").nextSibling).toHaveTextContent("200");
  });

  it("says that no target was set instead of showing 0%", () => {
    render(<YtdTargetGauge yearToDate={{ from: "2025-01", to: "2025-03", totalActual: null, totalTarget: null, achievementPercentage: null }} />);
    expect(screen.getByText("Target belum ditetapkan")).toBeInTheDocument();
    expect(screen.getByTestId("ytd-gauge-value")).toHaveTextContent("—");
  });
});
