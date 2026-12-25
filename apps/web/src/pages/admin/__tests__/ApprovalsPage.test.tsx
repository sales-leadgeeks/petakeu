import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../../../test/render";
import { ApprovalsPage } from "../ApprovalsPage";

import type { ApprovalStatus, ApprovalWorkflowListItem } from "../../../types/approval";

const addToast = vi.fn();
const submitMutate = vi.fn();
const publishMutate = vi.fn();
const lockMutate = vi.fn();
const unlockMutate = vi.fn();
const approvalsArgs = vi.fn();

let items: ApprovalWorkflowListItem[] = [];
let locks: Array<{ period: string; lockedAt: string; lockedBy: string; reason?: string | null }> = [];

vi.mock("../../../hooks/useToast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../hooks/useToast")>()),
  useToast: () => ({ addToast })
}));

vi.mock("../../../hooks/useApprovals", () => ({
  useApprovals: (filters: unknown) => {
    approvalsArgs(filters);
    return { data: { data: items, total: items.length }, isLoading: false, isError: false, refetch: vi.fn() };
  },
  usePeriodLocks: () => ({ data: locks, isLoading: false, isError: false, refetch: vi.fn() }),
  useApprovalActions: () => ({
    submit: { mutate: submitMutate, isPending: false },
    publish: { mutate: publishMutate, isPending: false },
    review: { mutateAsync: vi.fn(), isPending: false },
    approve: { mutateAsync: vi.fn(), isPending: false }
  }),
  usePeriodLockActions: () => ({
    lock: { mutate: lockMutate, isPending: false },
    unlock: { mutate: unlockMutate, isPending: false }
  })
}));

function workflow(status: ApprovalStatus, id = "wf-1"): ApprovalWorkflowListItem {
  return {
    id,
    uploadId: `up-${id}`,
    period: "2024-08",
    status,
    submittedBy: "operator",
    submittedAt: "2024-09-01T00:00:00Z",
    createdAt: "2024-09-01T00:00:00Z",
    updatedAt: "2024-09-01T00:00:00Z",
    ownUpload: false,
    upload: { filename: "laporan.xlsx", createdBy: "operator", rowCount: 10, confirmedAt: null }
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  items = [];
  locks = [];
});

describe("ApprovalsPage confirmations", () => {
  it("publishes only after confirming", () => {
    items = [workflow("approved")];
    renderWithProviders(<ApprovalsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Publikasikan" }));
    expect(publishMutate).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog", { name: "Terbitkan data unggahan ini?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Terbitkan" }));
    expect(publishMutate).toHaveBeenCalledTimes(1);
    expect(publishMutate.mock.calls[0][0]).toBe("wf-1");

    const options = publishMutate.mock.calls[0][1] as { onSuccess: () => void; onError: (e: Error) => void };
    act(() => {
      options.onSuccess();
    });
    expect(addToast).toHaveBeenCalledWith("success", "Unggahan diterbitkan.");
    act(() => {
      options.onError(new Error("Ditolak server"));
    });
    expect(addToast).toHaveBeenCalledWith("error", "Ditolak server");
  });

  it("does not publish on Cancel or Escape", () => {
    items = [workflow("approved")];
    renderWithProviders(<ApprovalsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Publikasikan" }));
    fireEvent.click(screen.getByRole("button", { name: "Batal" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Publikasikan" }));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(publishMutate).not.toHaveBeenCalled();
  });

  it("locks a period only after confirming, and never on Cancel", () => {
    renderWithProviders(<ApprovalsPage />);
    fireEvent.change(screen.getByLabelText("Periode"), { target: { value: "2024-08" } });
    const form = screen.getByLabelText("Periode").closest("form") as HTMLFormElement;
    fireEvent.click(within(form).getByRole("button", { name: "Kunci periode" }));
    expect(lockMutate).not.toHaveBeenCalled();

    const dialog = screen.getByRole("alertdialog", { name: /^Kunci periode .*2024/ });
    fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(lockMutate).not.toHaveBeenCalled();

    fireEvent.click(within(form).getByRole("button", { name: "Kunci periode" }));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(lockMutate).not.toHaveBeenCalled();

    fireEvent.click(within(form).getByRole("button", { name: "Kunci periode" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Kunci periode" }));
    expect(lockMutate).toHaveBeenCalledTimes(1);
    expect(lockMutate.mock.calls[0][0]).toEqual({ period: "2024-08", reason: undefined });
    act(() => {
      (lockMutate.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();
    });
    expect(addToast).toHaveBeenCalledWith("success", expect.stringContaining("dikunci"));
  });

  it("unlocks a period only after confirming, and never on Cancel/Escape", () => {
    locks = [{ period: "2024-08", lockedAt: "2024-09-01T00:00:00Z", lockedBy: "admin", reason: "Tutup buku" }];
    renderWithProviders(<ApprovalsPage />);

    const open = () => fireEvent.click(screen.getByRole("button", { name: /^Buka kunci periode/ }));
    open();
    fireEvent.click(screen.getByRole("button", { name: "Batal" }));
    open();
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(unlockMutate).not.toHaveBeenCalled();

    open();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Buka kunci" }));
    expect(unlockMutate).toHaveBeenCalledTimes(1);
    expect(unlockMutate.mock.calls[0][0]).toEqual({ period: "2024-08" });
    act(() => {
      (unlockMutate.mock.calls[0][1] as { onError: (e: Error) => void }).onError(new Error("Tidak berwenang"));
    });
    expect(addToast).toHaveBeenCalledWith("error", "Tidak berwenang");
  });
});

describe("ApprovalsPage URL filters", () => {
  it("reads status and page from the URL", () => {
    items = [workflow("approved")];
    renderWithProviders(<ApprovalsPage />, { initialEntries: ["/admin/approvals?status=approved&page=3"] });
    expect(approvalsArgs).toHaveBeenLastCalledWith({ status: "approved", page: 3, pageSize: 25 });
    expect(screen.getByRole("tab", { name: "Disetujui" })).toHaveAttribute("aria-selected", "true");
  });

  it("falls back on invalid params and writes the filter on tab click", () => {
    renderWithProviders(<ApprovalsPage />, { initialEntries: ["/admin/approvals?status=bogus&page=-2"] });
    expect(approvalsArgs).toHaveBeenLastCalledWith({ status: undefined, page: 1, pageSize: 25 });
    fireEvent.click(screen.getByRole("tab", { name: "Dalam Tinjauan" }));
    expect(approvalsArgs).toHaveBeenLastCalledWith({ status: "under_review", page: 1, pageSize: 25 });
  });

  it("shows the empty state through QueryState", () => {
    renderWithProviders(<ApprovalsPage />);
    expect(screen.getByText("Tidak ada unggahan pada filter ini.")).toBeInTheDocument();
  });
});

describe("ApprovalsPage submit", () => {
  it("submits a draft immediately and toasts the result", () => {
    items = [workflow("draft")];
    renderWithProviders(<ApprovalsPage />);
    fireEvent.click(screen.getByRole("button", { name: "Ajukan" }));
    expect(submitMutate).toHaveBeenCalledTimes(1);
    act(() => {
      (submitMutate.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();
    });
    expect(addToast).toHaveBeenCalledWith("success", "Unggahan diajukan untuk ditinjau.");
  });
});
