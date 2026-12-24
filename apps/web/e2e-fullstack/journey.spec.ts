import { buildWorkbook, ExcelJS, expect, openAs, test } from "./support";

import type { Page } from "@playwright/test";

const PERIOD = "2026-10";
const FILENAME = "setoran-oktober-2026.xlsx";

/** What an operator typically receives: free-text names, rupiah text, a total row, gaps. */
const MESSY_ROWS = [
  ["Kode BPS", "Provinsi", "Kabupaten", "Bulan", "Gross Setoran", "Bagi Hasil", "Target", "Sumber"],
  ["7371", "Sulawesi Selatan", "Kota Makassar", PERIOD, "Rp 2.500.000.000", "", 3_000_000_000, "SETORAN"],
  ["7306", "Sulawesi Selatan", "Kab. Gowa", PERIOD, 1_200_000_000, 100_000_000, "", "SETORAN"],
  ["", "Jawa Tengah", "Kota Semarangg", PERIOD, "800.000.000", "", "", "SETORAN"],
  ["7308", "Sulawesi Selatan", "Kab. Maros", PERIOD, "sembilan ratus juta", "", "", "SETORAN"],
  ["7372", "Sulawesi Selatan", "Kota Parepare", PERIOD, "", "", "", "SETORAN"],
  ["JUMLAH", "", "", "", 4_500_000_000, "", "", ""]
];
// 2,5 M + 1,2 M + 0,8 M + 0,9 M. Parepare did not report and must not count as zero.
const TOTAL = 5_400_000_000;

const approvalRow = (page: Page) => page.getByTestId("approval-row").filter({ hasText: FILENAME });

async function exportReport(page: Page, format: "pdf" | "excel") {
  await page.goto(`/reports?period=${PERIOD}`);
  await page.getByLabel("Format").selectOption(format);
  const provinces = page.getByRole("listbox", { name: "Pilih provinsi untuk laporan" });
  await provinces.getByRole("option", { name: "Sulawesi Selatan" }).click();
  await provinces.getByRole("option", { name: "Jawa Tengah" }).click();
  await page.getByRole("button", { name: "Buat laporan" }).click();

  const job = page.getByTestId("report-job-row").filter({ hasText: format === "pdf" ? "PDF" : "Excel" });
  await expect(job).toHaveAttribute("data-status", "completed", { timeout: 30_000 });
  const href = await job.getByRole("link", { name: /Unduh laporan/ }).getAttribute("href");
  const response = await page.request.get(href!);
  expect(response.ok()).toBe(true);
  return response.body();
}

test("a messy workbook travels from upload to published figures and exports", async ({ browser }) => {
  const operator = await openAs(browser, "operator");

  await test.step("upload and correct the rejected rows", async () => {
    await operator.goto("/uploads");
    await operator.locator('input[type="file"]').setInputFiles({
      name: FILENAME,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: await buildWorkbook(MESSY_ROWS)
    });
    await expect(operator.getByText("Tinjau dan koreksi baris")).toBeVisible({ timeout: 30_000 });
    await expect(operator.getByText("Menampilkan 5 dari 5 baris.")).toBeVisible();

    const confirm = operator.getByRole("button", { name: "Konfirmasi & simpan" });
    await expect(confirm).toBeDisabled();

    await operator.getByLabel("Nama wilayah baris 4").fill("Kota Semarang");
    await operator.getByRole("button", { name: "Simpan perubahan baris 4" }).click();
    await expect(operator.getByRole("button", { name: "Simpan perubahan baris 4" })).toBeDisabled();
    await operator.getByLabel("Nominal bruto baris 5").fill("900000000");
    await operator.getByRole("button", { name: "Simpan perubahan baris 5" }).click();
    await expect(operator.getByRole("button", { name: "Simpan perubahan baris 5" })).toBeDisabled();

    // One warning each for Gowa's 15% mismatch and Parepare's missing amount.
    const warnings = operator.getByRole("group", { name: "Setujui peringatan sebelum konfirmasi" }).getByRole("checkbox");
    await expect(warnings).toHaveCount(2);
    for (let index = 0; index < 2; index += 1) await warnings.nth(index).check();
    await confirm.click();
    await expect(operator.getByTestId("upload-phase-label")).toHaveText(/tersimpan|selesai/i, { timeout: 30_000 });
    await operator.getByRole("button", { name: "Ajukan persetujuan" }).click();
    await expect(operator.getByTestId("upload-approval-status")).toContainText("Dalam Tinjauan");
  });

  const admin = await openAs(browser, "admin");
  await test.step("review, approve and publish", async () => {
    await admin.goto("/admin/approvals");
    const row = approvalRow(admin);
    await expect(row).toHaveAttribute("data-status", "under_review");

    await row.getByRole("button", { name: "Tinjau" }).click();
    const review = admin.getByRole("dialog", { name: "Tinjau unggahan" });
    await review.getByLabel("Catatan tinjauan").fill("Sesuai rekap kas daerah.");
    await review.getByRole("button", { name: "Setujui" }).click();
    await expect(row).toHaveAttribute("data-status", "approved");

    await row.getByRole("button", { name: "Publikasikan" }).click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Terbitkan" }).click();
    await expect(row).toHaveAttribute("data-status", "published");
  });

  const viewer = await openAs(browser, "viewer");
  await test.step("the same total shows on the map and in analytics", async () => {
    await viewer.goto(`/map?period=${PERIOD}`);
    await expect(viewer.locator(".leaflet-interactive").first()).toBeVisible();
    await viewer.getByRole("radio", { name: "Tabel" }).click();
    await expect(viewer.getByRole("row", { name: /Kota Makassar/ }).first()).toContainText("Rp 2,5 M");

    const overview = viewer.waitForResponse((response) => response.url().includes("/analytics/overview") && response.ok());
    await viewer.goto(`/analytics?period=${PERIOD}`);
    expect(JSON.stringify(await (await overview).json())).toContain(String(TOTAL));
    await expect(viewer.locator("main")).toContainText(/5,4/);
  });

  await test.step("export and download Excel and PDF", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await exportReport(viewer, "excel")) as never);
    const cells = workbook.worksheets.flatMap((sheet) => {
      const values: unknown[] = [];
      sheet.eachRow((row) => row.eachCell((cell) => values.push(cell.value)));
      return values;
    });
    expect(cells).toContain(2_500_000_000);
    expect(cells.map(Number)).toContain(TOTAL);
    const firstSheet = workbook.worksheets[0];
    const parepare = firstSheet.getColumn(1).values.indexOf("Kota Parepare");
    expect(firstSheet.getRow(parepare).getCell(2).value).toBe("Belum lapor");

    const pdf = await exportReport(viewer, "pdf");
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(2_000);
  });

  await test.step("a public visitor sees the map without amounts", async () => {
    const visitor = await openAs(browser, "public");
    await visitor.goto(`/map?period=${PERIOD}`);
    await expect(visitor.locator(".leaflet-interactive").first()).toBeVisible();
    expect(await visitor.locator("body").innerText()).not.toMatch(/Rp\s*\d/);
  });
});
