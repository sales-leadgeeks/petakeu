import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import { __resetFocusTrapStackForTests } from "../../../hooks/useFocusTrap";
import { SavedViewsMenu } from "../SavedViewsMenu";

const deleteMutate = vi.fn();
const updateMutate = vi.fn();
const view = { page: "map", params: {}, visibility: "private", owner: { id: "me", name: "Ani" }, editable: true, createdAt: "", updatedAt: "" };
const views = [
  { ...view, id: "v1", name: "Tampilan A" },
  { ...view, id: "v2", name: "Tampilan B", visibility: "team", owner: { id: "budi", name: "Budi" }, editable: false }
];

vi.mock("../../../hooks/useSavedViews", () => ({
  useSavedViews: () => ({ data: views, isLoading: false, isError: false, isSuccess: true }),
  useCreateSavedView: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false }),
  useUpdateSavedView: () => ({ mutate: updateMutate, isPending: false, error: null }),
  useDeleteSavedView: () => ({ mutate: deleteMutate, isPending: false, isError: false })
}));

async function openMenu() {
  render(
    <MemoryRouter initialEntries={["/map?period=2026-08&lain=x"]}>
      <SavedViewsMenu page="map" isPublic={false} />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole("button", { name: "Tampilan tersimpan" }));
}

async function openDialog() {
  await openMenu();
  await userEvent.click(screen.getByRole("button", { name: "Hapus tampilan Tampilan A" }));
  return screen.getByRole("alertdialog");
}

describe("SavedViewsMenu delete confirmation", () => {
  beforeEach(() => {
    deleteMutate.mockClear();
  });
  afterEach(() => __resetFocusTrapStackForTests());

  it("opens an alertdialog and keeps the menu open", async () => {
    const dialog = await openDialog();
    expect(within(dialog).getByText('Hapus tampilan "Tampilan A"?')).toBeInTheDocument();
    expect(screen.getAllByTestId("saved-view-item")).toHaveLength(2);
    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it("does not close the menu on pointerdown inside the dialog or Escape", async () => {
    const dialog = await openDialog();
    fireEvent.pointerDown(within(dialog).getByRole("button", { name: "Hapus" }));
    expect(screen.getAllByTestId("saved-view-item")).toHaveLength(2);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getAllByTestId("saved-view-item")).toHaveLength(2);
  });

  it("deletes on confirm", async () => {
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Hapus" }));
    expect(deleteMutate).toHaveBeenCalledWith("v1");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps the view on cancel", async () => {
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(deleteMutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getAllByTestId("saved-view-item")).toHaveLength(2);
  });
});

describe("SavedViewsMenu changes", () => {
  it("offers changes only for views that this person may change", async () => {
    await openMenu();
    expect(screen.getByText("Tim, oleh Budi")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ubah tampilan Tampilan B" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hapus tampilan Tampilan B" })).toBeNull();
  });

  it("renames and shares without touching the filters, unless asked to", async () => {
    updateMutate.mockClear();
    await openMenu();
    await userEvent.click(screen.getByRole("button", { name: "Ubah tampilan Tampilan A" }));
    const name = screen.getByLabelText("Nama tampilan");
    await userEvent.clear(name);
    await userEvent.type(name, " Rapat ");
    await userEvent.click(screen.getByLabelText("Bagikan ke tim"));
    await userEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(updateMutate.mock.calls[0][0]).toEqual({ id: "v1", change: { name: "Rapat", visibility: "team" } });
    await userEvent.click(screen.getByLabelText("Ganti filternya dengan yang terbuka sekarang"));
    await userEvent.click(screen.getByRole("button", { name: "Simpan" }));
    expect(updateMutate.mock.calls[1][0]).toEqual({ id: "v1", change: { name: "Rapat", visibility: "team", params: { period: "2026-08" } } });
  });
});
