import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setAuthForTests } from "../../../lib/auth";
import { showsKept, showsLive } from "../../../lib/kept-data";
import { renderWithProviders } from "../../../test/render";
import { ConnectionBanner } from "../ConnectionBanner";

const renewSession = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("../../../lib/auth", async (original) => ({ ...(await original<typeof import("../../../lib/auth")>()), renewSession }));

describe("ConnectionBanner", () => {
  afterEach(() => act(() => showsLive()));

  it("dates the oldest figures on screen and goes away once the server answers", async () => {
    setAuthForTests("viewer");
    const { queryClient } = renderWithProviders(<ConnectionBanner />);
    const refetch = vi.spyOn(queryClient, "invalidateQueries");
    expect(screen.queryByTestId("connection-banner")).not.toBeInTheDocument();
    act(() => showsKept(Date.UTC(2026, 11, 25, 3, 0)));
    act(() => showsKept(Date.UTC(2026, 11, 24, 3, 0)));
    act(() => showsKept(Date.UTC(2026, 11, 25, 4, 0)));
    expect(screen.getByTestId("connection-banner")).toHaveTextContent(/Tidak terhubung ke server\. Angka yang tampil tersimpan pada 24 Des 2026/);

    renewSession.mockRejectedValueOnce(new Error("masih putus"));
    fireEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Coba lagi" })).toBeEnabled());
    expect(refetch).not.toHaveBeenCalled();
    renewSession.mockResolvedValue(undefined);
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(screen.queryByTestId("connection-banner")).not.toBeInTheDocument());
    expect(refetch).toHaveBeenCalled();
  });
});
