import { test, expect, type Page, signInAs } from "./fixtures";

const titles = (page: Page) => page.getByTestId("template-section").getByLabel(/^Judul bagian/).evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));

test.describe("Penyusun templat laporan", () => {
  test("sections are sorted with the keyboard, and the preview follows", async ({ page }) => {
    await signInAs(page, "admin");
    await page.goto("/admin/report-builder");
    await expect.poll(() => titles(page)).toEqual(["Ringkasan", "Peta Penerimaan", "Peringkat"]);
    const preview = page.getByTestId("template-preview");
    await expect(preview.getByRole("heading", { level: 2, includeHidden: true }).first()).toHaveText("Ringkasan");

    // Pick up, two down, put down; each step is announced.
    await page.getByRole("button", { name: "Pindahkan Ringkasan" }).focus();
    await page.keyboard.press("Space");
    await expect(page.getByText(/Ringkasan diangkat dari posisi 1 dari 3/)).toBeAttached();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByText(/sekarang di posisi 2 dari 3/)).toBeAttached();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByText(/sekarang di posisi 3 dari 3/)).toBeAttached();
    await page.keyboard.press("Space");
    await expect.poll(() => titles(page)).toEqual(["Peta Penerimaan", "Peringkat", "Ringkasan"]);
    await expect(preview.getByRole("heading", { level: 2, includeHidden: true }).first()).toHaveText("Peta Penerimaan");
  });

  test("sections are sorted with the mouse", async ({ page }) => {
    await signInAs(page, "admin");
    await page.goto("/admin/report-builder");
    const [from, to] = [page.getByRole("button", { name: "Pindahkan Peringkat" }), page.getByRole("button", { name: "Pindahkan Ringkasan" })];
    await from.scrollIntoViewIfNeeded();
    const [start, end] = [(await from.boundingBox())!, (await to.boundingBox())!];
    await page.mouse.move(start.x + 10, start.y + 10);
    await page.mouse.down();
    await page.mouse.move(start.x + 10, start.y - 20, { steps: 4 });
    await page.mouse.move(end.x + 10, end.y - 4, { steps: 10 });
    await page.mouse.up();
    await expect.poll(() => titles(page)).toEqual(["Peringkat", "Ringkasan", "Peta Penerimaan"]);
  });

  test("a saved template is offered for reports and schedules", async ({ page }) => {
    await signInAs(page, "admin");
    await page.goto("/admin/report-builder");
    await page.getByLabel("Nama templat").fill("Laporan Bupati");
    await page.getByLabel("Judul laporan").fill("Realisasi Penerimaan");
    await page.getByLabel("Nama instansi").fill("BPKAD Kabupaten Kudus");
    await expect(page.getByTestId("template-preview")).toContainText("Realisasi Penerimaan");
    await page.getByRole("button", { name: "Simpan templat" }).click();
    await expect(page.getByText(/Templat "Laporan Bupati" tersimpan/)).toBeVisible();

    await page.getByRole("navigation").getByRole("button", { name: "Ringkasan Laporan" }).click();
    await page.getByLabel("Jenis laporan").selectOption({ label: "Laporan Bupati" });
    await page.getByRole("option", { name: /Jawa Barat/ }).click();
    await page.getByRole("button", { name: "Buat laporan" }).click();
    await expect(page.getByTestId("report-job-row").first()).toContainText("Templat: Laporan Bupati");
    await page.getByRole("tab", { name: "Jadwal" }).click();
    await page.getByRole("button", { name: "Buat jadwal" }).click();
    await expect(page.getByRole("dialog").getByLabel("Isi laporan").getByRole("option", { name: "Laporan Bupati" })).toBeAttached();
  });

  test("viewers choose from the standard contents only", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/reports");
    await expect(page.getByLabel("Jenis laporan").getByRole("option", { name: "Lengkap" })).toBeAttached();
    await expect(page.getByLabel("Jenis laporan").locator("optgroup")).toHaveCount(1);
  });
});

test("the print page shows a report only with its token", async ({ page }) => {
  await page.goto("/print/report#contoh");
  await expect(page.locator('[data-print-state="ready"]')).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Laporan Penerimaan Daerah" })).toBeVisible();
  await page.goto("/about");
  await page.goto("/print/report#salah");
  await expect(page.locator('[data-print-state="failed"]')).toContainText("Laporan tidak dapat ditampilkan.");
});
