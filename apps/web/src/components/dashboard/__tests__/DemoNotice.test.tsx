import { screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { apiClient } from "../../../api/client";
import { renderWithProviders } from "../../../test/render";
import { DemoNotice } from "../DemoNotice";

afterEach(() => vi.restoreAllMocks());

it("says on every page that figures are invented, and nothing when they are real", async () => {
  const freshness = vi.spyOn(apiClient, "getFreshness").mockResolvedValue({ dataAsOf: null, mvRefreshedAt: null, lastUploadId: null, demo: true });
  const { unmount } = renderWithProviders(<DemoNotice />);
  expect(await screen.findByRole("note")).toHaveTextContent("Semua angka di sini dibuat-buat");
  unmount();
  freshness.mockResolvedValue({ dataAsOf: null, mvRefreshedAt: null, lastUploadId: null });
  const { container } = renderWithProviders(<DemoNotice />);
  await vi.waitFor(() => expect(freshness).toHaveBeenCalledTimes(2));
  expect(container.querySelector("[role=note]")).toBeNull();
});
