import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { ProvinceMultiSelect } from "../ProvinceMultiSelect";

const OPTIONS = [
  { id: "11", name: "Aceh" },
  { id: "12", name: "Sumatera Utara" },
  { id: "31", name: "DKI Jakarta" }
];

function Harness({ initial = [] }: { initial?: string[] }) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <>
      <ProvinceMultiSelect options={OPTIONS} value={value} onChange={setValue} />
      <output data-testid="value">{value.join(",")}</output>
    </>
  );
}

describe("ProvinceMultiSelect", () => {
  it("is a multiselectable listbox with one option per province", () => {
    render(<Harness />);
    const listbox = screen.getByRole("listbox", { name: "Pilih provinsi untuk laporan" });
    expect(listbox).toHaveAttribute("aria-multiselectable", "true");
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("filters options by the search text", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByLabelText("Cari provinsi"), "jak");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: "DKI Jakarta" })).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Cari provinsi"));
    await user.type(screen.getByLabelText("Cari provinsi"), "zzz");
    expect(screen.getByText("Provinsi tidak ditemukan.")).toBeInTheDocument();
  });

  it("says it is loading or failed instead of claiming there are no provinces", () => {
    const { rerender } = render(<ProvinceMultiSelect options={[]} value={[]} onChange={() => undefined} status="pending" />);
    expect(screen.getByText("Memuat daftar provinsi…")).toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    rerender(<ProvinceMultiSelect options={[]} value={[]} onChange={() => undefined} status="error" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Gagal memuat daftar provinsi");
  });

  it("toggles options on click and shows the count", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("option", { name: "Aceh" }));
    expect(screen.getByRole("option", { name: "Aceh" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("1 dipilih")).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Aceh" }));
    expect(screen.getByText("0 dipilih")).toBeInTheDocument();
  });

  it("Pilih semua selects every visible option and Kosongkan clears", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Pilih semua" }));
    expect(screen.getByTestId("value")).toHaveTextContent("11,12,31");
    await user.click(screen.getByRole("button", { name: "Kosongkan" }));
    expect(screen.getByTestId("value")).toHaveTextContent("");
    expect(screen.getByText("0 dipilih")).toBeInTheDocument();
  });

  it("Pilih semua only adds the filtered options", async () => {
    const user = userEvent.setup();
    render(<Harness initial={["11"]} />);
    await user.type(screen.getByLabelText("Cari provinsi"), "sumatera");
    await user.click(screen.getByRole("button", { name: "Pilih semua" }));
    expect(screen.getByTestId("value")).toHaveTextContent("11,12");
  });

  it("supports Arrow keys and Space on the listbox, and Escape clears the search", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const listbox = screen.getByRole("listbox");
    listbox.focus();
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(listbox).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "Sumatera Utara" }).id);
    fireEvent.keyDown(listbox, { key: " " });
    expect(screen.getByTestId("value")).toHaveTextContent("12");
    fireEvent.keyDown(listbox, { key: "ArrowUp" });
    fireEvent.keyDown(listbox, { key: " " });
    expect(screen.getByTestId("value")).toHaveTextContent("12,11");

    const search = screen.getByLabelText("Cari provinsi");
    await user.type(search, "aceh");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });
});
