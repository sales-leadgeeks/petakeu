import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "../CommandPalette";
import { setAuthForTests, type UserRole } from "../../lib/auth";
import { __resetFocusTrapStackForTests } from "../../hooks/useFocusTrap";

vi.mock("../../hooks/useRegions", () => ({
  useRegions: () => ({ data: [] })
}));

const PAGE_LABELS = {
  map: "Peta Panas",
  analytics: "Analitik Eksekutif",
  reports: "Ringkasan Laporan",
  upload: "Unggah Data Excel",
  about: "Tentang Petakeu",
  audit: "Jejak Audit",
  builder: "Penyusun Laporan",
  approvals: "Persetujuan",
  targets: "Target Pendapatan",
  users: "Pengguna"
} as const;

const ACTION_LABELS = {
  template: "Unduh Templat Excel",
  newReport: "Buat Laporan Baru",
  analytics: "Lihat Analitik"
} as const;

const setRole = (role: UserRole) => setAuthForTests(role);

async function renderAndSearch(query: string) {
  const user = userEvent.setup();
  render(<CommandPalette open onClose={() => undefined} onNavigate={() => undefined} />);
  const input = await screen.findByRole("textbox");
  await user.type(input, query);
}

const has = (name: string) => screen.queryByRole("button", { name }) !== null;

describe("CommandPalette role filtering", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows only public pages and no quick actions for the public role", async () => {
    setRole("public");
    await renderAndSearch("a");

    expect(has(PAGE_LABELS.map)).toBe(true);
    expect(has(PAGE_LABELS.about)).toBe(true);
    for (const label of [
      PAGE_LABELS.analytics,
      PAGE_LABELS.reports,
      PAGE_LABELS.upload,
      PAGE_LABELS.audit,
      PAGE_LABELS.approvals,
      ...Object.values(ACTION_LABELS)
    ]) {
      expect(has(label)).toBe(false);
    }
  });

  it("shows analytics and reports but not uploads or admin pages for viewer", async () => {
    setRole("viewer");
    await renderAndSearch("a");

    expect(has(PAGE_LABELS.analytics)).toBe(true);
    expect(has(PAGE_LABELS.reports)).toBe(true);
    expect(has(ACTION_LABELS.analytics)).toBe(true);
    expect(has(ACTION_LABELS.newReport)).toBe(true);
    expect(has(PAGE_LABELS.upload)).toBe(false);
    expect(has(ACTION_LABELS.template)).toBe(false);
    expect(has(PAGE_LABELS.audit)).toBe(false);
    expect(has(PAGE_LABELS.users)).toBe(false);
  });

  it("shows every page and quick action for admin", async () => {
    setRole("admin");

    // Results are capped at 8, so search for each label individually.
    for (const label of [...Object.values(PAGE_LABELS), ...Object.values(ACTION_LABELS)]) {
      const { unmount } = render(
        <CommandPalette open onClose={() => undefined} onNavigate={() => undefined} />
      );
      const input = await screen.findByRole("textbox");
      // The palette resets its query once its open animation flips to visible (10ms timer);
      // wait for that so the synchronous change below is not wiped.
      await waitFor(() => expect(input.closest(".scale-100")).not.toBeNull());
      await act(async () => undefined); // flush the reset effect that runs with that commit
      fireEvent.change(input, { target: { value: label } });
      expect(has(label)).toBe(true);
      unmount();
    }
  });

  it("reports no results when searching for a disallowed label", async () => {
    setRole("viewer");
    await renderAndSearch("Jejak Audit");

    expect(has(PAGE_LABELS.audit)).toBe(false);
    expect(screen.getByText(/Tidak ada hasil/)).toBeInTheDocument();
  });
});

describe("CommandPalette focus management", () => {
  beforeEach(() => {
    localStorage.clear();
    setRole("viewer");
  });

  afterEach(() => {
    __resetFocusTrapStackForTests();
  });

  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Buka palet
        </button>
        <CommandPalette open={open} onClose={() => setOpen(false)} onNavigate={() => undefined} />
      </>
    );
  }

  it("focuses the input on open, closes on Escape and returns focus to the opener", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const opener = screen.getByRole("button", { name: "Buka palet" });
    await user.click(opener);

    const input = await screen.findByRole("textbox");
    await waitFor(() => expect(input).toHaveFocus());

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });
});
