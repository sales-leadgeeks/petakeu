import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../../../api/client";
import { renderWithProviders } from "../../../test/render";
import { IntegrationsPage } from "../IntegrationsPage";

import type { ApiKey, Webhook } from "../../../types/integration";

const DAY = 86_400_000;
const key = (overrides: Partial<ApiKey> = {}): ApiKey => ({
  id: "k-1", name: "Bappeda", hint: "x7Qk", permissions: ["revenue:read"], regions: [], requestsPerMinute: 120, createdBy: "Ani", creatorDisabled: false,
  createdAt: "2026-10-01T00:00:00.000Z", expiresAt: new Date(Date.now() + 100 * DAY).toISOString(), lastUsedAt: null, status: "active", ...overrides
});
const webhook: Webhook = {
  id: "w-1", name: "Bappeda", url: "https://bappeda.contoh.go.id/x", createdBy: "Ani", createdAt: "2026-10-01T00:00:00.000Z",
  deliveries: [{ id: "d-1", type: "period.published", status: "waiting", attempts: 2, result: "HTTP 503", createdAt: "2026-12-01T00:00:00.000Z" }]
};

describe("IntegrationsPage", () => {
  beforeEach(() => {
    vi.spyOn(apiClient, "listApiKeys").mockResolvedValue([key(), key({ id: "k-2", name: "Lama", status: "revoked" }), key({ id: "k-3", name: "Portal", creatorDisabled: true })]);
    vi.spyOn(apiClient, "listWebhooks").mockResolvedValue([webhook]);
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows a new key once, and keeps what was chosen for it", async () => {
    const create = vi.spyOn(apiClient, "createApiKey").mockResolvedValue({ apiKey: key({ name: "SIPD" }), key: "petakeu_rahasia" });
    renderWithProviders(<IntegrationsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Buat kunci" }));
    const panel = screen.getByRole("dialog", { name: "Buat kunci API" });
    const submit = within(panel).getByRole("button", { name: "Buat kunci" });
    fireEvent.change(within(panel).getByLabelText("Nama sistem"), { target: { value: " SIPD " } });
    fireEvent.click(within(panel).getByRole("checkbox", { name: /^Penerimaan/ }));
    expect(submit).toBeDisabled();
    fireEvent.click(within(panel).getByRole("checkbox", { name: /^Target/ }));
    fireEvent.click(within(panel).getByRole("radio", { name: "Wilayah tertentu" }));
    // An empty list would mean all regions.
    expect(submit).toBeDisabled();
    fireEvent.click(within(panel).getByRole("radio", { name: "Semua wilayah" }));
    fireEvent.change(within(panel).getByLabelText("Masa berlaku"), { target: { value: "30" } });
    fireEvent.click(submit);
    expect(await screen.findByLabelText("Kunci API", { selector: "input" })).toHaveValue("petakeu_rahasia");
    expect(create.mock.calls[0][0]).toEqual({ name: "SIPD", permissions: ["targets:read"], regionIds: [], expiresInDays: 30, requestsPerMinute: 120 });
    fireEvent.click(screen.getByRole("button", { name: "Tutup panel" }));
    expect(screen.queryByDisplayValue("petakeu_rahasia")).not.toBeInTheDocument();
  });

  it("revokes after asking, and warns of a key whose maker is gone", async () => {
    const revoke = vi.spyOn(apiClient, "revokeApiKey").mockResolvedValue();
    renderWithProviders(<IntegrationsPage />);
    const [active, revoked, orphan] = await screen.findAllByTestId("api-key-row");
    expect(revoked).toHaveTextContent("Dicabut");
    expect(within(revoked).queryByRole("button")).not.toBeInTheDocument();
    expect(orphan).toHaveTextContent("Pembuatnya sudah nonaktif");
    fireEvent.click(within(active).getByRole("button", { name: "Cabut kunci Bappeda" }));
    expect(revoke).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cabut kunci" }));
    await waitFor(() => expect(revoke.mock.calls[0][0]).toBe("k-1"));
  });

  it("says how the last calls of a webhook went, and why an address is refused", async () => {
    vi.spyOn(apiClient, "createWebhook").mockRejectedValue(new Error("Alamat webhook harus memakai https://"));
    renderWithProviders(<IntegrationsPage />);
    expect(await screen.findByTestId("webhook-row")).toHaveTextContent(/Menunggu.*Angka dipublikasikan.*HTTP 503, dicoba 2 kali/);
    fireEvent.click(screen.getByRole("button", { name: "Tambah webhook" }));
    const panel = screen.getByRole("dialog", { name: "Tambah webhook" });
    fireEvent.change(within(panel).getByLabelText("Nama sistem"), { target: { value: "SIPD" } });
    fireEvent.change(within(panel).getByLabelText("Alamat"), { target: { value: "http://sipd.contoh.go.id" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Tambah webhook" }));
    expect(await within(panel).findByRole("alert")).toHaveTextContent("harus memakai https://");
  });
});
