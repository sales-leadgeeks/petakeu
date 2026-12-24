import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import { __resetFocusTrapStackForTests } from "../../../hooks/useFocusTrap";
import { SavedViewsMenu } from "../SavedViewsMenu";

const deleteMutate = vi.fn();
const views = [
  { id: "v1", page: "map", name: "Tampilan A", params: {}, createdAt: "", updatedAt: "" }
];

vi.mock("../../../hooks/useSavedViews", () => ({
  useSavedViews: () => ({ data: views, isLoading: false, isError: false, isSuccess: true }),
  useCreateSavedView: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isError: false }),
  useDeleteSavedView: () => ({ mutate: deleteMutate, isPending: false, isError: false })
}));

async function openDialog() {
  render(
    <MemoryRouter>
      <SavedViewsMenu page="map" isPublic={false} />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole("button", { name: "Tampilan tersimpan" }));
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
    expect(screen.getByTestId("saved-view-item")).toBeInTheDocument();
    expect(deleteMutate).not.toHaveBeenCalled();
  });

  it("does not close the menu on pointerdown inside the dialog or Escape", async () => {
    const dialog = await openDialog();
    fireEvent.pointerDown(within(dialog).getByRole("button", { name: "Hapus" }));
    expect(screen.getByTestId("saved-view-item")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByTestId("saved-view-item")).toBeInTheDocument();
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
    expect(screen.getByTestId("saved-view-item")).toBeInTheDocument();
  });
});
