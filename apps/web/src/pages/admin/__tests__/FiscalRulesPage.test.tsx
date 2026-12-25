import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fiscalRuleHandlers, resetFiscalRules } from "../../../mocks/fiscal-rule-handlers";
import { handlers } from "../../../mocks/handlers";
import { renderWithProviders } from "../../../test/render";
import { FiscalRulesPage, parseRate } from "../FiscalRulesPage";

const server = setupServer(...fiscalRuleHandlers, ...handlers);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(() => resetFiscalRules());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const rows = () => screen.getAllByTestId("fiscal-rule-row").map((row) => row.textContent);

async function fill(rate: string, from: string, to = "") {
  await userEvent.clear(screen.getByLabelText("Bagian provinsi (%)"));
  await userEvent.type(screen.getByLabelText("Bagian provinsi (%)"), rate);
  await userEvent.type(screen.getByLabelText("Berlaku mulai"), from);
  if (to) await userEvent.type(screen.getByLabelText(/Berlaku sampai/), to);
  await userEvent.type(screen.getByLabelText("Dasar atau alasan"), "Perda baru");
}

describe("parseRate", () => {
  it.each([["15", 0.15], ["12,5", 0.125], ["12.345", 0.12345], ["0", 0], ["100", 1], ["100,1", null], ["-1", null], ["1,2345", null], ["", null], ["abc", null]])("%s -> %s", (text, expected) =>
    expect(parseRate(text)).toBe(expected));
});

describe("FiscalRulesPage", () => {
  it("lists the national rule, which cannot be ended", async () => {
    renderWithProviders(<FiscalRulesPage />);
    expect(await screen.findByTestId("fiscal-rule-row")).toHaveTextContent("Seluruh IndonesiaSemua jenis15%Awal pencatatan – seterusnyaBerlaku");
    expect(screen.queryByRole("button", { name: /^Akhiri/ })).not.toBeInTheDocument();
  });

  it("saves a rule only after its impact was shown for exactly these values", async () => {
    renderWithProviders(<FiscalRulesPage />);
    await screen.findByTestId("fiscal-rule-row");
    await fill("20", "2026-01", "2026-03");
    await userEvent.click(screen.getByRole("button", { name: "Lihat dampak" }));

    const preview = within(await screen.findByTestId("rule-preview"));
    expect(preview.getByText(/Versi 1 \(15%\) berakhir sebelum Jan 2026/)).toBeInTheDocument();
    expect(preview.getByText("Mulai Apr 2026 tarifnya kembali 15%.")).toBeInTheDocument();
    expect(preview.getByText("Selisih").nextSibling).toHaveTextContent(/Rp/);

    // A change after the preview makes it outdated.
    await userEvent.type(screen.getByLabelText("Dasar atau alasan"), "!");
    expect(screen.queryByTestId("rule-preview")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Lihat dampak" }));
    await userEvent.click(await screen.findByRole("button", { name: "Simpan aturan" }));

    await userEvent.click(await screen.findByRole("checkbox", { name: /sudah berakhir/ }));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(rows().join("|")).toMatch(/20%.*Jan 2026 – Mar 2026/);
  });

  it("explains invalid input instead of sending it", async () => {
    renderWithProviders(<FiscalRulesPage />);
    await fill("120", "2026-01");
    await userEvent.click(screen.getByRole("button", { name: "Lihat dampak" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Tarif harus antara 0 dan 100 persen");
  });

  it("ends a specific rule with a reason", async () => {
    renderWithProviders(<FiscalRulesPage />);
    await screen.findByTestId("fiscal-rule-row");
    await userEvent.selectOptions(screen.getByLabelText("Jenis penerimaan"), "PKB");
    await fill("30", "2025-01");
    await userEvent.click(screen.getByRole("button", { name: "Lihat dampak" }));
    await userEvent.click(await screen.findByRole("button", { name: "Simpan aturan" }));

    await userEvent.click(await screen.findByRole("button", { name: "Akhiri aturan nasional PKB" }));
    const dialog = within(screen.getByRole("alertdialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Akhiri aturan" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Tulis alasan");
    await userEvent.type(dialog.getByLabelText("Alasan"), "Kembali ke nasional");
    await userEvent.click(dialog.getByRole("button", { name: "Akhiri aturan" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Akhiri aturan nasional PKB" })).not.toBeInTheDocument();
  });
});
