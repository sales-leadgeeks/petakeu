import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../api/client";
import { renderWithProviders } from "../../test/render";
import { UsersPage } from "../admin/UsersPage";
import { ProfilePage } from "../ProfilePage";

import type { TwoFactorStatus } from "../../types/account";
import type { ManagedUser, OpenInvite } from "../../types/user";

const jatim = { regionId: "35", name: "Jawa Timur", level: 1 as const };
const person = (id: string, name: string, rest: Partial<ManagedUser> = {}): ManagedUser => ({
  id, name, email: `${id}@contoh.go.id`, role: "operator", disabled: false, twoFactor: false, sso: false, lastLoginAt: null, createdAt: "2026-01-01T00:00:00Z", activeSessions: 1, regions: [jatim], ...rest
});
const invite: OpenInvite = { id: "i1", email: "tamu@contoh.go.id", name: "Tamu", role: "viewer", regions: [], invitedBy: "Ani", createdAt: "2026-01-01T00:00:00Z", expiresAt: "2026-01-08T00:00:00Z", expired: true };
const twoFactor: TwoFactorStatus = { enabled: false, available: true, required: false, recoveryCodesLeft: 0, recoveryCodesKept: false };
const signOut = vi.hoisted(() => vi.fn(async (work: () => Promise<void>) => work()));

vi.mock("../../lib/auth", async (original) => ({
  ...(await original<object>()),
  useAuth: () => ({ status: "signed-in", role: "admin", expired: false, epoch: 0, user: { id: "ani", email: "ani@contoh.go.id", name: "Ani", role: "admin" } }),
  getCredentials: async () => ({ token: "token" }),
  signIn: (work: () => Promise<unknown>) => work(),
  signOut
}));

beforeEach(() => {
  vi.restoreAllMocks();
  signOut.mockClear().mockImplementation(async (work) => work());
  vi.spyOn(apiClient, "getAuthOptions").mockResolvedValue({ passwordResetByEmail: true, sso: null });
});

describe("the page with accounts", () => {
  const open = async (name: string) => {
    fireEvent.click(await screen.findByRole("button", { name: `Kelola ${name}` }));
    return within(await screen.findByRole("dialog", { name }));
  };
  beforeEach(() => {
    vi.spyOn(apiClient, "listUsers").mockResolvedValue([
      person("ani", "Ani", { role: "admin", regions: [] }), person("budi", "Budi", { twoFactor: true, lastLoginAt: "2026-02-01T03:00:00Z" }),
      person("citra", "Citra", { regions: [] }), person("dedi", "Dedi", { role: "viewer", disabled: true, regions: [jatim, { ...jatim, regionId: "33", name: "Jawa Tengah" }, { ...jatim, regionId: "32", name: "Jawa Barat" }] })
    ]);
    vi.spyOn(apiClient, "listInvites").mockResolvedValue([invite]);
  });
  const names = () => screen.queryAllByTestId("user-row").map((row) => within(row).getByRole("rowheader").querySelector("span")!.textContent);

  it("lists people with what they may do, and finds them by name, role and status", async () => {
    renderWithProviders(<UsersPage />);
    await waitFor(() => expect(names()).toEqual(["Ani", "Budi", "Citra", "Dedi"]));
    expect(screen.getByText(/^1 operator dapat mengubah data semua wilayah/)).toBeInTheDocument();
    expect(screen.getAllByText("Jawa Timur, Jawa Tengah, +1 lagi").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Cari nama atau email"), { target: { value: "BUDI@" } });
    await waitFor(() => expect(names()).toEqual(["Budi"]));
    fireEvent.change(screen.getByLabelText("Cari nama atau email"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Saring menurut status"), { target: { value: "nonaktif" } });
    await waitFor(() => expect(names()).toEqual(["Dedi"]));
    fireEvent.change(screen.getByLabelText("Saring menurut peran"), { target: { value: "admin" } });
    expect(await screen.findByText("Tidak ada pengguna yang cocok.")).toBeInTheDocument();
  });

  it("invites an administrator, and shows a link that no mail could carry", async () => {
    const send = vi.spyOn(apiClient, "inviteUser").mockRejectedValueOnce(new Error("Email ini sudah memiliki akun")).mockResolvedValue({ sent: false, link: "https://petakeu.invalid/accept-invite#token=x" });
    renderWithProviders(<UsersPage />);
    fireEvent.click(screen.getByRole("button", { name: "Undang pengguna" }));
    const panel = within(await screen.findByRole("dialog", { name: "Undang pengguna" }));
    fireEvent.change(panel.getByLabelText("Nama lengkap"), { target: { value: " Eka " } });
    fireEvent.change(panel.getByLabelText("Email"), { target: { value: "eka@contoh.go.id" } });
    // An operator needs regions first; an administrator has none.
    expect(panel.getByRole("button", { name: "Kirim undangan" })).toBeDisabled();
    fireEvent.click(panel.getByRole("radio", { name: /Admin/ }));
    fireEvent.click(panel.getByRole("button", { name: "Kirim undangan" }));
    expect(await panel.findByRole("alert")).toHaveTextContent("Email ini sudah memiliki akun");
    fireEvent.click(panel.getByRole("button", { name: "Kirim undangan" }));
    expect(await screen.findByLabelText("Tautan")).toHaveValue("https://petakeu.invalid/accept-invite#token=x");
    expect(send.mock.calls.at(-1)![0]).toEqual({ email: "eka@contoh.go.id", name: "Eka", role: "admin", regionIds: [] });
  });

  it("renews and withdraws invitations", async () => {
    vi.spyOn(apiClient, "renewInvite").mockResolvedValue({ sent: true });
    const cancel = vi.spyOn(apiClient, "cancelInvite").mockResolvedValue(undefined as never);
    renderWithProviders(<UsersPage />);
    expect(await screen.findByText(/^Kedaluwarsa .* diundang oleh Ani$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Buat tautan baru" }));
    expect(await screen.findByText("Undangan baru dikirim ke tamu@contoh.go.id")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Batalkan undangan Tamu" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Batalkan undangan" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("i1"));
  });

  it("changes regions before the role, so that nobody works without limits for a moment", async () => {
    const order: string[] = [];
    vi.spyOn(apiClient, "setUserRegions").mockImplementation(async () => { order.push("regions"); return undefined as never; });
    const update = vi.spyOn(apiClient, "updateUser").mockImplementation(async () => { order.push("role"); return undefined as never; });
    renderWithProviders(<UsersPage />);
    const panel = await open("Budi");
    fireEvent.click(panel.getByRole("radio", { name: /Pengamat/ }));
    fireEvent.click(panel.getByRole("radio", { name: "Semua wilayah" }));
    fireEvent.click(panel.getByRole("button", { name: "Simpan akses" }));
    await waitFor(() => expect(order).toEqual(["regions", "role"]));
    expect(update.mock.calls[0][0]).toMatchObject({ id: "budi", role: "viewer" });
    expect(await screen.findByText("Akses Budi tersimpan")).toBeInTheDocument();
  });

  it("asks before it ends sessions, removes a second step or disables somebody", async () => {
    const calls = [vi.spyOn(apiClient, "endUserSessions"), vi.spyOn(apiClient, "resetUserTwoFactor"), vi.spyOn(apiClient, "updateUser")];
    for (const call of calls) call.mockResolvedValue(undefined as never);
    renderWithProviders(<UsersPage />);
    const steps = [["Akhiri 1 sesi", "Akhiri sesi"], ["Atur ulang dua langkah", "Atur ulang"], ["Nonaktifkan akun", "Nonaktifkan"]];
    for (const [index, [button, confirm]] of steps.entries()) {
      const panel = index === 0 ? await open("Budi") : within(await screen.findByRole("dialog", { name: "Budi" }));
      fireEvent.click(panel.getByRole("button", { name: button }));
      const question = within(await screen.findByRole("alertdialog"));
      expect(calls[index]).not.toHaveBeenCalled();
      fireEvent.click(question.getByRole("button", { name: confirm }));
      await waitFor(() => expect(calls[index]).toHaveBeenCalledTimes(1));
    }
    expect(calls[2]).toHaveBeenCalledWith({ id: "budi", disabled: true });
  });

  it("offers nobody to change the own role, and enables somebody again without a question", async () => {
    const update = vi.spyOn(apiClient, "updateUser").mockRejectedValue(new Error("Gagal menyimpan"));
    renderWithProviders(<UsersPage />);
    const own = await open("Ani");
    expect(own.getByText(/hanya dapat diubah oleh admin lain/)).toBeInTheDocument();
    for (const name of ["Simpan akses", "Atur ulang kata sandi", "Nonaktifkan akun"]) expect(own.queryByRole("button", { name })).not.toBeInTheDocument();
    fireEvent.click(own.getByRole("button", { name: "Tutup panel" }));
    const other = await open("Dedi");
    fireEvent.click(other.getByRole("button", { name: "Aktifkan kembali" }));
    expect(await other.findByText("Gagal menyimpan")).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith({ id: "dedi", disabled: false });
  });
});

describe("the own profile", () => {
  beforeEach(() => {
    vi.spyOn(apiClient, "getMe").mockResolvedValue({ sub: "ani", email: "ani@contoh.go.id", name: "Ani", role: "admin", signInThrough: null, scope: { unrestricted: true, regionIds: [], regions: [] } });
    vi.spyOn(apiClient, "getTwoFactor").mockResolvedValue(twoFactor);
    vi.spyOn(apiClient, "listNotificationPreferences").mockResolvedValue([{ kind: "backup", label: "Cadangan", description: "Bila cadangan gagal.", inApp: true, email: null }]);
    vi.spyOn(apiClient, "listSessions").mockResolvedValue([
      { id: "s1", current: true, userAgent: null, ipAddress: "10.0.0.1", createdAt: "2026-01-01T00:00:00Z", lastUsedAt: "2026-01-01T00:00:00Z" },
      { id: "s2", current: false, userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/130.0", ipAddress: null, createdAt: "2026-01-01T00:00:00Z", lastUsedAt: "2026-01-01T00:00:00Z" }
    ]);
  });

  it("changes the password, and says why it cannot", async () => {
    const change = vi.spyOn(apiClient, "changePassword").mockRejectedValueOnce(new Error("Kata sandi saat ini salah")).mockResolvedValue(undefined as never);
    renderWithProviders(<ProfilePage />);
    fireEvent.change(await screen.findByLabelText("Kata sandi saat ini"), { target: { value: "yang lama" } });
    fireEvent.change(screen.getByLabelText("Kata sandi baru"), { target: { value: "trombon senja lumut" } });
    fireEvent.click(screen.getByRole("button", { name: "Ubah kata sandi" }));
    expect(await screen.findByText("Kata sandi saat ini salah")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ubah kata sandi" }));
    expect(await screen.findByText(/^Kata sandi diubah/)).toBeInTheDocument();
    expect(change).toHaveBeenLastCalledWith({ currentPassword: "yang lama", newPassword: "trombon senja lumut" }, "token");
    expect(screen.getByLabelText("Kata sandi saat ini")).toHaveValue("");
  });

  it("puts one device out, and all of them after a question", async () => {
    const end = vi.spyOn(apiClient, "endSession").mockResolvedValue(undefined as never);
    const all = vi.spyOn(apiClient, "logoutEverywhere").mockResolvedValue(undefined as never);
    renderWithProviders(<ProfilePage />);
    expect(await screen.findAllByTestId("session-row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^Keluarkan / }));
    await waitFor(() => expect(end.mock.calls[0][0]).toBe("s2"));
    fireEvent.click(screen.getByRole("button", { name: "Keluar dari semua perangkat" }));
    expect(all).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keluar dari semua" }));
    await waitFor(() => expect(all).toHaveBeenCalledWith("token"));
  });

  it("connects an app, and lets nobody go on without having kept the codes", async () => {
    vi.spyOn(apiClient, "setUpTwoFactor").mockResolvedValue({ secret: "ABCD EFGH", uri: "otpauth://totp/Petakeu:ani?secret=ABCDEFGH", token: "setup" });
    const enable = vi.spyOn(apiClient, "enableTwoFactor").mockResolvedValue({ recoveryCodes: ["aaaa-1111", "bbbb-2222"] });
    const kept = vi.spyOn(apiClient, "confirmRecoveryCodes").mockResolvedValue(undefined as never);
    renderWithProviders(<ProfilePage />);
    const card = within(screen.getByRole("region", { name: "Autentikasi dua langkah" }));
    fireEvent.click(await card.findByRole("button", { name: "Aktifkan" }));
    fireEvent.change(card.getByLabelText("Kata sandi Anda"), { target: { value: "rahasia" } });
    fireEvent.click(card.getByRole("button", { name: "Lanjut" }));
    fireEvent.change(await card.findByLabelText("Kode verifikasi"), { target: { value: "123456" } });
    fireEvent.click(card.getByRole("button", { name: "Aktifkan" }));
    expect(await card.findByText("bbbb-2222")).toBeInTheDocument();
    expect(enable.mock.calls[0][0]).toEqual({ token: "setup", code: "123456" });
    expect(card.getByRole("button", { name: "Selesai" })).toBeDisabled();
    fireEvent.click(card.getByLabelText("Saya sudah menyimpan kode ini"));
    fireEvent.click(card.getByRole("button", { name: "Selesai" }));
    await waitFor(() => expect(kept).toHaveBeenCalledTimes(1));
  });

  it.each([
    ["is about to lose its codes", { recoveryCodesLeft: 1, recoveryCodesKept: true }, /hampir habis/, true],
    ["never kept its codes", { recoveryCodesLeft: 8, recoveryCodesKept: false }, /belum pernah dikonfirmasi/, true],
    ["must have it", { recoveryCodesLeft: 8, recoveryCodesKept: true, required: true }, /mewajibkannya untuk admin/, false]
  ])("tells an account that %s what to do", async (_who, status, text, canStop) => {
    vi.spyOn(apiClient, "getTwoFactor").mockResolvedValue({ ...twoFactor, enabled: true, ...status });
    renderWithProviders(<ProfilePage />);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "Matikan" })).toHaveLength(canStop ? 1 : 0);
  });

  it("keeps a choice about messages only when the server does", async () => {
    const save = vi.spyOn(apiClient, "saveNotificationPreference").mockRejectedValue(new Error("Gagal menyimpan pilihan"));
    renderWithProviders(<ProfilePage />);
    const box = await screen.findByRole("checkbox", { name: "Di aplikasi" });
    fireEvent.click(box);
    expect(await screen.findByText("Gagal menyimpan pilihan")).toBeInTheDocument();
    expect(box).toBeChecked();
    expect(save.mock.calls[0][0]).toEqual({ kind: "backup", inApp: false, email: false });
  });
});
