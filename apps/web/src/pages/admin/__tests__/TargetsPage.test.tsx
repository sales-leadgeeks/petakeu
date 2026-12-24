import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiHttpError } from "../../../api/client";
import { renderWithProviders } from "../../../test/render";
import { TargetsPage } from "../TargetsPage";

import type { Region } from "../../../types/region";

const addToast = vi.fn();
const registerMutate = vi.fn();
const targetsArgs = vi.fn();

const provinces: Region[] = [
  { id: "p1", code: "31", name: "DKI Jakarta", level: "province" },
  { id: "p2", code: "32", name: "Jawa Barat", level: "province" }
];
const regencies: Region[] = [{ id: "r1", code: "3201", name: "Kab. Bogor", level: "regency", parentId: "p2" }];
let locks: Array<{ period: string }> = [];

vi.mock("../../../hooks/useToast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../hooks/useToast")>()),
  useToast: () => ({ addToast })
}));

vi.mock("../../../hooks/useRevenueTypes", () => ({ useRevenueTypes: () => ({ data: [{ code: "setoran", name: "Setoran" }, { code: "pkb", name: "PKB" }] }) }));

vi.mock("../../../hooks/usePeriods", () => ({
  usePeriods: () => ({ data: ["2024-08", "2024-07"], isError: false, isSuccess: true })
}));

vi.mock("../../../hooks/useRegions", () => ({
  useRegions: (params: { level: string }) => ({
    data: params.level === "province" ? provinces : regencies,
    isLoading: false,
    isError: false,
    refetch: vi.fn()
  })
}));

vi.mock("../../../hooks/useApprovals", () => ({
  usePeriodLocks: () => ({ data: locks })
}));

vi.mock("../../../hooks/useTargets", () => ({
  useTargets: (params: unknown) => {
    targetsArgs(params);
    return {
      data: [
        { id: "t1", regionId: "r1", regionName: "Kab. Bogor", regionLevel: 2, period: "2024-08", revenueType: "setoran", target: 1_000_000, createdBy: "a" },
        { id: "t2", regionId: "r1", regionName: "Kab. Bogor", regionLevel: 2, period: "2024-08", revenueType: "pkb", target: 7_000, createdBy: "a" }
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn()
    };
  },
  useRegisterTarget: () => ({ mutate: registerMutate, isPending: false })
}));

function enterValue(value: string) {
  fireEvent.change(screen.getByLabelText("Target baru Kab. Bogor"), { target: { value } });
}

beforeEach(() => {
  vi.clearAllMocks();
  locks = [];
});

describe("TargetsPage save confirmation", () => {
  const url = ["/admin/targets?tp=2024-08&prov=p2"];

  it("shows region and old -> new value and saves only after confirm", () => {
    renderWithProviders(<TargetsPage />, { initialEntries: url });
    enterValue("2500000");
    fireEvent.click(screen.getByRole("button", { name: "Simpan target Kab. Bogor" }));
    expect(registerMutate).not.toHaveBeenCalled();

    const dialog = screen.getByRole("alertdialog", { name: "Simpan target?" });
    expect(within(dialog).getByText("Kab. Bogor")).toBeInTheDocument();
    expect(dialog.textContent).toContain("1.000.000");
    expect(dialog.textContent).toContain("2.500.000");

    fireEvent.click(within(dialog).getByRole("button", { name: "Simpan target" }));
    expect(registerMutate).toHaveBeenCalledTimes(1);
    expect(registerMutate.mock.calls[0][0]).toEqual({ regionId: "r1", period: "2024-08", revenueType: "setoran", target: 2_500_000 });

    act(() => {

      (registerMutate.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();

    });
    expect(addToast).toHaveBeenCalledWith("success", "Target Kab. Bogor tersimpan.");
  });

  it("never saves on Cancel or Escape", () => {
    renderWithProviders(<TargetsPage />, { initialEntries: url });
    enterValue("2500000");
    fireEvent.click(screen.getByRole("button", { name: "Simpan target Kab. Bogor" }));
    fireEvent.click(screen.getByRole("button", { name: "Batal" }));
    fireEvent.click(screen.getByRole("button", { name: "Simpan target Kab. Bogor" }));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(registerMutate).not.toHaveBeenCalled();
  });

  it("toasts the locked-period message on 409", () => {
    renderWithProviders(<TargetsPage />, { initialEntries: url });
    enterValue("2500000");
    fireEvent.click(screen.getByRole("button", { name: "Simpan target Kab. Bogor" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Simpan target" }));
    act(() => {
      (registerMutate.mock.calls[0][1] as { onError: (e: Error) => void }).onError(new ApiHttpError(409, "locked"));
    });
    expect(addToast).toHaveBeenCalledWith("error", "Periode terkunci; target tidak dapat diubah");
  });

  it("keeps an inline alert for an invalid number and does not open the dialog", () => {
    renderWithProviders(<TargetsPage />, { initialEntries: url });
    enterValue("-5");
    fireEvent.click(screen.getByRole("button", { name: "Simpan target Kab. Bogor" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Masukkan angka target yang valid");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("TargetsPage URL filters", () => {
  it("reads period (tp) and province (prov) from the URL", () => {
    renderWithProviders(<TargetsPage />, { initialEntries: ["/admin/targets?tp=2024-07&prov=p2"] });
    expect(screen.getByLabelText("Periode")).toHaveValue("2024-07");
    expect(screen.getByLabelText("Provinsi")).toHaveValue("p2");
    expect(targetsArgs).toHaveBeenLastCalledWith({ period: "2024-07", provinceIds: ["p2"], revenueTypes: ["setoran"] });
  });

  it("defaults to the newest period and first province, and writes changes", () => {
    renderWithProviders(<TargetsPage />);
    expect(screen.getByLabelText("Periode")).toHaveValue("2024-08");
    expect(screen.getByLabelText("Provinsi")).toHaveValue("p1");
    fireEvent.change(screen.getByLabelText("Provinsi"), { target: { value: "p2" } });
    expect(screen.getByLabelText("Provinsi")).toHaveValue("p2");
  });

  it("keeps a separate target per revenue type", () => {
    renderWithProviders(<TargetsPage />, { initialEntries: ["/admin/targets?tp=2024-08&prov=p2"] });
    expect(screen.getByLabelText("Target baru Kab. Bogor")).toHaveValue(1_000_000);
    fireEvent.change(screen.getByLabelText("Jenis penerimaan"), { target: { value: "pkb" } });
    expect(screen.getByLabelText("Target baru Kab. Bogor")).toHaveValue(7_000);
    expect(targetsArgs).toHaveBeenLastCalledWith(expect.objectContaining({ revenueTypes: ["pkb"] }));
  });

  it("shows the locked notice and disables saving", () => {
    locks = [{ period: "2024-08" }];
    renderWithProviders(<TargetsPage />, { initialEntries: ["/admin/targets?tp=2024-08&prov=p2"] });
    expect(screen.getByTestId("targets-locked")).toBeInTheDocument();
    expect(screen.getByLabelText("Target baru Kab. Bogor")).toBeDisabled();
  });
});
