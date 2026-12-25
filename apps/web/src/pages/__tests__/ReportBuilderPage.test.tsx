import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "../../test/render";
import { ReportBuilderPage } from "../ReportBuilderPage";

import type { ReportTemplate, ReportTemplateInput } from "../../types/report-template";

const state = vi.hoisted(() => ({
  templates: [] as ReportTemplate[],
  preview: undefined as unknown,
  isLoading: false,
  isError: false,
  load: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn()
}));

vi.mock("../../hooks/useReportTemplates", () => ({
  useReportTemplates: () => ({
    data: state.isLoading || state.isError ? undefined : state.templates,
    isLoading: state.isLoading,
    isError: state.isError,
    error: state.isError ? new Error("Server tidak tersedia") : null,
    refetch: vi.fn()
  }),
  useReportTemplateMutations: () => ({
    create: { mutateAsync: state.create, isPending: false },
    update: { mutateAsync: state.update, isPending: false },
    remove: { mutateAsync: state.remove, isPending: false }
  }),
  useLoadReportTemplate: () => state.load,
  useReportPreviewData: () => ({ data: state.preview, isLoading: false, isError: false, refetch: vi.fn() })
}));

const saved: ReportTemplate = {
  id: "t-1",
  name: "Laporan Triwulan",
  description: "Untuk rapat pimpinan",
  layout: [
    { id: "a", type: "top-10-rank", title: "Peringkat Daerah" },
    { id: "b", type: "custom-text", title: "Catatan Kepala Badan" }
  ],
  branding: { documentTitle: "", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", instansiName: "BPKAD Jawa Barat", pejabatName: "Siti Aminah", pejabatNIP: "19800101", includeAnnexes: false },
  isDefault: false,
  createdBy: "admin-1",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-05T03:00:00.000Z"
};

beforeEach(() => {
  state.templates = [];
  state.isLoading = false;
  state.isError = false;
  state.load.mockReset().mockImplementation(async (id: string) => state.templates.find((template) => template.id === id));
  state.create.mockReset();
  state.update.mockReset();
  state.remove.mockReset();
});

function library() {
  return screen.getByRole("region", { name: "Pustaka templat" });
}

const sectionTitles = () => screen.getAllByTestId("template-section").map((item) => within(item).getByLabelText<HTMLInputElement>(/^Judul bagian/).value);

describe("ReportBuilderPage", () => {
  it("adds, renames, moves and removes sections", () => {
    renderWithProviders(<ReportBuilderPage />);
    fireEvent.click(screen.getByRole("button", { name: "Teks Bebas" }));
    fireEvent.change(screen.getByLabelText("Isi Teks Bebas"), { target: { value: "Dasar hukum" } });
    fireEvent.change(screen.getByLabelText("Judul bagian Teks Bebas"), { target: { value: "Pengantar" } });
    for (let step = 0; step < 3; step += 1) fireEvent.click(screen.getByRole("button", { name: "Naikkan Pengantar" }));
    expect(sectionTitles()).toEqual(["Pengantar", "Ringkasan", "Peta Penerimaan", "Peringkat"]);
    expect(screen.getByRole("button", { name: "Naikkan Pengantar" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Hapus bagian Ringkasan" }));
    expect(sectionTitles()).toEqual(["Pengantar", "Peta Penerimaan", "Peringkat"]);
    expect(screen.getByLabelText("Isi Pengantar")).toHaveValue("Dasar hukum");
  });

  it("asks before unsaved changes are lost", async () => {
    state.templates = [saved];
    renderWithProviders(<ReportBuilderPage />);
    fireEvent.change(screen.getByLabelText("Nama templat"), { target: { value: "Setengah jadi" } });
    expect(screen.getByText("Belum disimpan")).toBeInTheDocument();
    fireEvent.click(within(library()).getByRole("button", { name: "Muat templat Laporan Triwulan" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Buang perubahan?" })).getByRole("button", { name: "Lanjut menyunting" }));
    expect(screen.getByLabelText("Nama templat")).toHaveValue("Setengah jadi");
    fireEvent.click(within(library()).getByRole("button", { name: "Muat templat Laporan Triwulan" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Buang" }));
    await waitFor(() => expect(screen.getByLabelText("Nama templat")).toHaveValue("Laporan Triwulan"));
    expect(screen.queryByText("Belum disimpan")).not.toBeInTheDocument();
  });

  it("refuses a file that is no picture as logo", async () => {
    renderWithProviders(<ReportBuilderPage />);
    fireEvent.change(screen.getByLabelText("Pilih logo"), { target: { files: [new File(["x"], "logo.svg", { type: "image/svg+xml" })] } });
    expect(await screen.findByText("Pilih gambar PNG atau JPEG.")).toBeInTheDocument();
    // A name and a type do not make a picture.
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("rusak")));
    fireEvent.change(screen.getByLabelText("Pilih logo"), { target: { files: [new File(["x"], "logo.png", { type: "image/png" })] } });
    expect(await screen.findByText("Gambar tidak dapat dibaca.")).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  describe("while something is still on its way", () => {
    /** A promise that the test settles. */
    const later = <T,>() => {
      let settle!: (value: T) => void;
      return { promise: new Promise<T>((resolve) => (settle = resolve)), settle: (value: T) => act(async () => settle(value)) };
    };
    const name = () => screen.getByLabelText("Nama templat");

    it("keeps what is typed during a save, and says that it is not saved", async () => {
      const answer = later<ReportTemplate>();
      state.create.mockReturnValue(answer.promise);
      renderWithProviders(<ReportBuilderPage />);
      fireEvent.change(name(), { target: { value: "Rekap" } });
      fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));
      fireEvent.change(name(), { target: { value: "Rekap 2026" } });
      await answer.settle({ ...saved, id: "t-9", name: "Rekap" });
      expect(name()).toHaveValue("Rekap 2026");
      expect(screen.getByText("Belum disimpan")).toBeInTheDocument();
      // The next save changes the same template instead of making another.
      state.update.mockResolvedValue({ ...saved, id: "t-9", name: "Rekap 2026" });
      fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));
      await waitFor(() => expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ id: "t-9" })));
      await waitFor(() => expect(screen.queryByText("Belum disimpan")).not.toBeInTheDocument());
    });

    it("leaves another template on screen that was opened during a save", async () => {
      const answer = later<ReportTemplate>();
      state.templates = [saved];
      state.create.mockReturnValue(answer.promise);
      renderWithProviders(<ReportBuilderPage />);
      fireEvent.change(name(), { target: { value: "Rekap" } });
      fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));
      fireEvent.click(within(library()).getByRole("button", { name: "Muat templat Laporan Triwulan" }));
      fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Buang" }));
      await waitFor(() => expect(name()).toHaveValue("Laporan Triwulan"));
      await answer.settle({ ...saved, id: "t-9", name: "Rekap" });
      expect(name()).toHaveValue("Laporan Triwulan");
      state.update.mockResolvedValue(saved);
      fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));
      await waitFor(() => expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ id: "t-1" })));
    });

    it("keeps letterhead fields that are typed while a logo is being read", async () => {
      const picture = later<{ width: number; height: number; close: () => void }>();
      vi.stubGlobal("createImageBitmap", () => picture.promise);
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["png"], { type: "image/png" })));
      renderWithProviders(<ReportBuilderPage />);
      fireEvent.change(screen.getByLabelText("Pilih logo"), { target: { files: [new File(["x"], "logo.png", { type: "image/png" })] } });
      fireEvent.change(screen.getByLabelText("Nama instansi"), { target: { value: "BPKAD Kudus" } });
      await picture.settle({ width: 10, height: 10, close: () => undefined });
      expect(await screen.findByRole("img", { name: "Logo yang dipakai" })).toHaveAttribute("src", "data:image/png;base64,cG5n");
      expect(screen.getByLabelText("Nama instansi")).toHaveValue("BPKAD Kudus");
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
  });

  it("states what templates decide", () => {
    renderWithProviders(<ReportBuilderPage />);

    expect(screen.getByText(/Templat menentukan isi, urutan, kop surat, dan tanda tangan/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Simpan templat" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Templat baru" })).toBeInTheDocument();
    expect(screen.queryByText(/Template/)).not.toBeInTheDocument();
  });

  it("requires a name before saving", async () => {
    renderWithProviders(<ReportBuilderPage />);

    fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));

    expect(await screen.findByText("Nama templat wajib diisi sebelum menyimpan.")).toBeInTheDocument();
    expect(state.create).not.toHaveBeenCalled();
  });

  it("creates a new template, then the re-rendered library shows it", async () => {
    state.create.mockImplementation(async (input: ReportTemplateInput) => {
      const created = { ...saved, ...input, id: "t-new" };
      state.templates = [created];
      return created;
    });
    const view = renderWithProviders(<ReportBuilderPage />);
    expect(within(library()).getByText("Belum ada templat tersimpan.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Nama templat"), { target: { value: "  Laporan Baru " } });
    fireEvent.change(screen.getByLabelText("Deskripsi templat"), { target: { value: "Uji" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));

    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
    expect(state.create).toHaveBeenCalledWith({
      name: "Laporan Baru",
      description: "Uji",
      layout: ["Ringkasan", "Peta Penerimaan", "Peringkat"].map((title) => expect.objectContaining({ title })),
      // Nothing is made up about the agency.
      branding: { documentTitle: "", address: "", logo: "", footer: "", city: "", pejabatJabatan: "", instansiName: "", pejabatName: "", pejabatNIP: "", includeAnnexes: true }
    });
    expect(await screen.findByText(/Templat "Laporan Baru" tersimpan/)).toBeInTheDocument();

    view.rerender(<ReportBuilderPage />);
    expect(within(library()).getByText("Laporan Baru")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sunting templat" })).toBeInTheDocument();
  });

  it("shows a save error as a toast", async () => {
    state.create.mockRejectedValue(new Error("Nama templat sudah digunakan"));
    renderWithProviders(<ReportBuilderPage />);

    fireEvent.change(screen.getByLabelText("Nama templat"), { target: { value: "Duplikat" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));

    expect(await screen.findByText("Nama templat sudah digunakan")).toBeInTheDocument();
  });

  it("lists templates, loads one into the builder and updates it on save", async () => {
    state.templates = [saved];
    state.update.mockImplementation(async ({ input }: { id: string; input: ReportTemplateInput }) => ({ ...saved, ...input }));
    renderWithProviders(<ReportBuilderPage />);

    expect(within(library()).getByText("Laporan Triwulan")).toBeInTheDocument();
    fireEvent.click(within(library()).getByRole("button", { name: "Muat templat Laporan Triwulan" }));

    await waitFor(() => expect(screen.getByLabelText("Nama templat")).toHaveValue("Laporan Triwulan"));
    expect(screen.getByLabelText("Deskripsi templat")).toHaveValue("Untuk rapat pimpinan");
    expect(screen.getByDisplayValue("BPKAD Jawa Barat")).toBeInTheDocument();
    expect(sectionTitles()).toEqual(["Peringkat Daerah", "Catatan Kepala Badan"]);

    fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    expect(state.update).toHaveBeenCalledWith({
      id: "t-1",
      input: { name: saved.name, description: saved.description, layout: saved.layout, branding: saved.branding }
    });
    expect(state.create).not.toHaveBeenCalled();
  });

  it("'Templat baru' resets the builder so the next save creates", async () => {
    state.templates = [saved];
    state.create.mockResolvedValue({ ...saved, id: "t-2", name: "Salinan" });
    renderWithProviders(<ReportBuilderPage />);
    fireEvent.click(within(library()).getByRole("button", { name: "Muat templat Laporan Triwulan" }));
    await waitFor(() => expect(screen.getByLabelText("Nama templat")).toHaveValue("Laporan Triwulan"));

    fireEvent.click(screen.getByRole("button", { name: "Templat baru" }));

    expect(screen.getByLabelText("Nama templat")).toHaveValue("");
    expect(screen.getByLabelText("Nama instansi")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Nama templat"), { target: { value: "Salinan" } });
    fireEvent.click(screen.getByRole("button", { name: "Simpan templat" }));
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
    expect(state.update).not.toHaveBeenCalled();
  });

  it("deletes a template only after confirmation", async () => {
    state.templates = [saved];
    state.remove.mockResolvedValue(undefined);
    renderWithProviders(<ReportBuilderPage />);

    fireEvent.click(within(library()).getByRole("button", { name: "Hapus templat Laporan Triwulan" }));
    const dialog = screen.getByRole("alertdialog", { name: "Hapus templat?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(state.remove).not.toHaveBeenCalled();

    fireEvent.click(within(library()).getByRole("button", { name: "Hapus templat Laporan Triwulan" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hapus templat" }));

    await waitFor(() => expect(state.remove).toHaveBeenCalledWith("t-1"));
    expect(await screen.findByText('Templat "Laporan Triwulan" dihapus.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("renders the library's error state with QueryState", () => {
    state.isError = true;
    renderWithProviders(<ReportBuilderPage />);

    expect(within(library()).getByRole("alert")).toHaveTextContent("Gagal memuat pustaka templat.");
  });
});
