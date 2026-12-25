import { test, expect, signInAs } from "./fixtures";

test.describe("Laporan terjadwal", () => {
  test("an operator plans a report, runs it, changes it and removes it", async ({ page }) => {
    await signInAs(page, "operator");
    await page.goto("/reports");
    await page.getByRole("tab", { name: "Jadwal" }).click();
    await expect(page).toHaveURL(/tab=jadwal/);
    await expect(page.getByText("Belum ada jadwal.")).toBeVisible();

    await page.getByRole("button", { name: "Buat jadwal" }).click();
    const panel = page.getByRole("dialog", { name: "Buat jadwal" });
    await expect(panel.getByLabel("Penerima", { exact: true })).toHaveValue("operator@contoh.go.id");
    await panel.getByLabel("Nama jadwal").fill("Rekap pimpinan");
    await panel.getByLabel("Tanggal").selectOption("31");
    await expect(panel.getByText("Pada bulan yang lebih pendek: hari terakhir.")).toBeVisible();
    await panel.getByLabel("Jam").fill("06:15");
    await panel.getByLabel("Zona waktu").selectOption("WITA");
    await panel.getByLabel("Penerima", { exact: true }).fill("operator@contoh.go.id, kepala");
    await panel.getByRole("button", { name: "Simpan jadwal" }).click();
    await expect(panel.getByRole("alert")).toHaveText('"kepala" bukan alamat surel.');
    await panel.getByLabel("Penerima", { exact: true }).fill("operator@contoh.go.id\nkepala@gmail.com");
    await panel.getByRole("button", { name: "Simpan jadwal" }).click();
    await expect(panel.getByRole("alert")).toContainText("tidak termasuk domain yang diizinkan");
    await panel.getByLabel("Penerima", { exact: true }).fill("operator@contoh.go.id\nkepala@kudus.go.id");
    await panel.getByRole("button", { name: "Simpan jadwal" }).click();

    const row = page.getByTestId("schedule-row");
    await expect(row).toContainText("Setiap bulan tanggal 31, atau hari terakhir bila lebih pendek, pukul 06.15 WITA");
    await expect(row).toContainText("kepala@kudus.go.id");
    await row.getByRole("button", { name: "Jalankan Rekap pimpinan sekarang" }).click();
    await expect(row.getByText("Sedang diproses")).toBeVisible();
    await expect(row.getByText("Aktif")).toBeVisible({ timeout: 15_000 });

    // The report itself is on the other tab, where a half-filled form waits as it was left.
    await page.getByRole("tab", { name: "Laporan" }).click();
    const report = page.getByTestId("report-job-row").filter({ hasText: "Jadwal: Rekap pimpinan" });
    await expect(report).toHaveCount(1, { timeout: 15_000 });
    await expect(report).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
    await page.getByLabel("Format").selectOption("excel");
    await page.getByRole("tab", { name: "Jadwal" }).click();
    await page.getByRole("tab", { name: "Laporan" }).click();
    await expect(page.getByLabel("Format")).toHaveValue("excel");
    await page.getByRole("tab", { name: "Jadwal" }).click();

    await row.getByRole("button", { name: "Ubah Rekap pimpinan" }).click();
    const edit = page.getByRole("dialog", { name: "Ubah jadwal" });
    await edit.getByLabel("Frekuensi").selectOption({ label: "Mingguan" });
    await edit.getByLabel("Hari").selectOption({ label: "Jumat" });
    await edit.getByLabel("Jadwal aktif").uncheck();
    await edit.getByRole("button", { name: "Simpan jadwal" }).click();
    await expect(row).toContainText("Setiap Jumat pukul 06.15 WITA");
    await expect(row.getByText("Dihentikan")).toBeVisible();

    await row.getByRole("button", { name: "Hapus Rekap pimpinan" }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Hapus jadwal" }).click();
    await expect(page.getByText("Belum ada jadwal.")).toBeVisible();
  });

  test("a viewer makes reports but plans none", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/reports?tab=jadwal");
    await expect(page.getByRole("heading", { name: "Laporan saya" })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
  });
});

test("a finished report is downloaded through the app", async ({ page }) => {
  await signInAs(page, "viewer");
  await page.goto("/reports");
  await page.getByRole("option", { name: /Jawa Barat/ }).click();
  await page.getByRole("button", { name: "Buat laporan" }).click();
  const row = page.getByTestId("report-job-row").first();
  await expect(row).toHaveAttribute("data-status", "completed", { timeout: 15_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: /Unduh laporan/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/^laporan-petakeu-\d{4}-\d{2}\.pdf$/);
});
