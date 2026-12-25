import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../api/client";
import { renderWithProviders } from "../../test/render";
import { UsersPage } from "../admin/UsersPage";
import { ProfilePage } from "../ProfilePage";

import type { AuthOptions } from "../../types/account";
import type { MeResponse } from "../../types/scope";
import type { ManagedUser } from "../../types/user";

const me: MeResponse = { sub: "u1", email: "ani@contoh.go.id", name: "Ani", role: "admin", signInThrough: null, scope: { unrestricted: true, regionIds: [], regions: [] } };
const budi: ManagedUser = { id: "u2", email: "budi@contoh.go.id", name: "Budi Santoso", role: "admin", disabled: false, twoFactor: true, sso: true, lastLoginAt: null, createdAt: "2026-01-01T00:00:00Z", activeSessions: 1, regions: [] };
let options: AuthOptions["sso"];

vi.mock("../../hooks/useMe", () => ({ useMe: () => ({ data: me }) }));
vi.mock("../../lib/auth", async (original) => ({
  ...(await original<object>()),
  useAuth: () => ({ status: "signed-in", role: "admin", expired: false, epoch: 0, user: { id: "u1", email: me.email, name: me.name, role: "admin" } })
}));

/** Accounts that are connected to the agency's identity provider (`sso`). */
describe("a password that does not count", () => {
  beforeEach(() => {
    me.signInThrough = null;
    options = { label: "SSO Pemprov", decidesAccess: false, passwords: false };
    vi.restoreAllMocks();
    // What the test is not about stays loading.
    const never = new Promise<never>(() => undefined);
    vi.spyOn(apiClient, "getTwoFactor").mockReturnValue(never);
    vi.spyOn(apiClient, "listSessions").mockReturnValue(never);
    vi.spyOn(apiClient, "listNotificationPreferences").mockReturnValue(never);
    vi.spyOn(apiClient, "getAuthOptions").mockImplementation(async () => ({ passwordResetByEmail: true, sso: options }));
    vi.spyOn(apiClient, "listUsers").mockResolvedValue([budi, { ...budi, id: "u3", name: "Citra Dewi", email: "citra@contoh.go.id", sso: false }]);
    vi.spyOn(apiClient, "listInvites").mockResolvedValue([]);
  });

  it("cannot be changed on the profile page, which says where instead", () => {
    const { unmount } = renderWithProviders(<ProfilePage />);
    expect(screen.getByRole("button", { name: "Ubah kata sandi" })).toBeInTheDocument();
    unmount();
    me.signInThrough = "SSO Pemprov";
    renderWithProviders(<ProfilePage />);
    expect(screen.queryByRole("button", { name: "Ubah kata sandi" })).not.toBeInTheDocument();
    expect(screen.getByText("Anda masuk lewat SSO Pemprov. Kata sandinya diatur di sana, bukan di Petakeu.")).toBeInTheDocument();
  });

  it.each([
    ["not offered to a connected account", "Budi Santoso", () => undefined, false],
    ["offered to others", "Citra Dewi", () => undefined, true],
    ["offered when passwords count beside the provider", "Budi Santoso", () => { options!.passwords = true; }, true],
    ["offered once there is no provider any more", "Budi Santoso", () => { options = null; }, true]
  ])("is %s by an administrator", async (_case, name, prepare, offered) => {
    prepare();
    renderWithProviders(<UsersPage />);
    fireEvent.click(await screen.findByRole("button", { name: `Kelola ${name}` }));
    await screen.findByRole("button", { name: "Nonaktifkan akun" });
    await waitFor(() => expect(screen.queryAllByRole("button", { name: "Atur ulang kata sandi" })).toHaveLength(offered ? 1 : 0));
  });
});
