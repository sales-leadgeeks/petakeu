import { readFile, writeFile } from "node:fs/promises";

import { acceptInvitation, buildWorkbook, ExcelJS, expect, firstAdminLink, invite, openVisitor, signOutAndIn, test } from "./support";

import type { Page } from "@playwright/test";

const PERIOD = "2026-10";
const FILENAME = "setoran-oktober-2026.xlsx";

/** What an operator typically receives: free-text names, rupiah text, several types, a total row, gaps. */
const MESSY_ROWS = [
  ["REKAPITULASI SETORAN PAJAK DAERAH"],
  [],
  ["Kode BPS", "Provinsi", "Kabupaten", "Bulan", "Jenis", "Gross Setoran", "Bagi Hasil", "Target", "Sumber"],
  ["7371", "Sulawesi Selatan", "Kota Makassar", PERIOD, "PBB-P2", "Rp 2.500.000.000", "", 3_000_000_000, "SETORAN"],
  ["7371", "Sulawesi Selatan", "Kota Makassar", PERIOD, "PKB", 500_000_000, "", "", "SETORAN"],
  ["7306", "Sulawesi Selatan", "Kab. Gowa", PERIOD, "PBB-P2", 1_200_000_000, 100_000_000, "", "SETORAN"],
  ["", "Jawa Tengah", "Kota Semarangg", PERIOD, "PBB-P2", "800.000.000", "", "", "SETORAN"],
  ["7308", "Sulawesi Selatan", "Kab. Maros", PERIOD, "PBB-P2", "sembilan ratus juta", "", "", "SETORAN"],
  ["7372", "Sulawesi Selatan", "Kota Parepare", PERIOD, "PBB-P2", "", "", "", "SETORAN"],
  ["7306", "Sulawesi Selatan", "Kab. Gowa", PERIOD, "PBB-P2", 1_200_000_000, 100_000_000, "", "SETORAN"],
  ["JUMLAH", "", "", "", "", 6_200_000_000, "", "", ""]
];
// 2,5 M + 0,5 M + 1,2 M + 0,8 M + 0,9 M. Parepare did not report and must not count as zero.
const TOTAL = 5_900_000_000;
const PKB = 500_000_000;

const approvalRow = (page: Page) => page.getByTestId("approval-row").filter({ hasText: FILENAME });

async function exportReport(page: Page, format: "pdf" | "excel", template?: string) {
  await page.goto(`/reports?period=${PERIOD}`);
  await page.getByLabel("Format").selectOption(format);
  if (template) await page.getByLabel("Jenis laporan").selectOption({ label: template });
  const provinces = page.getByRole("listbox", { name: "Pilih provinsi untuk laporan" });
  await provinces.getByRole("option", { name: "Sulawesi Selatan" }).click();
  await provinces.getByRole("option", { name: "Jawa Tengah" }).click();
  await page.getByRole("button", { name: "Buat laporan" }).click();

  // Administrators see the reports of others as well.
  const job = page.getByTestId("report-job-row").filter({ hasText: format === "pdf" ? "PDF" : "Excel" }).filter({ hasText: template ?? "Lengkap" });
  await expect(job).toHaveAttribute("data-status", "completed", { timeout: 30_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), job.getByRole("button", { name: /Unduh laporan/ }).click()]);
  expect(download.suggestedFilename()).toMatch(format === "pdf" ? /\.pdf$/ : /\.xlsx$/);
  return readFile(await download.path());
}

test("a messy workbook travels from upload to published figures and exports", async ({ browser }) => {
  const admin = await acceptInvitation(browser, firstAdminLink("admin@contoh.go.id", "Dewi Lestari"), "Dewi Lestari");
  const visitor = await openVisitor(browser);

  await test.step("an admin sets the provincial share of PKB to 30%", async () => {
    await admin.goto("/admin/fiscal-rules");
    await expect(admin.getByTestId("fiscal-rule-row")).toHaveCount(1);
    await admin.getByLabel("Jenis penerimaan").selectOption({ label: "PKB" });
    await admin.getByLabel("Bagian provinsi (%)").fill("30");
    await admin.getByLabel("Berlaku mulai").fill(PERIOD);
    await admin.getByLabel("Dasar atau alasan").fill("Perda uji perjalanan penuh");
    await admin.getByRole("button", { name: "Lihat dampak" }).click();
    await expect(admin.getByTestId("rule-preview")).toBeVisible();
    await admin.getByRole("button", { name: "Simpan aturan" }).click();
    await expect(admin.getByTestId("fiscal-rule-row").filter({ hasText: "PKB" })).toContainText("30%");
  });

  const operatorLink = await invite(admin, {
    name: "Budi Santoso", email: "operator@contoh.go.id", role: "Operator", regions: ["Sulawesi Selatan", "Jawa Tengah"]
  });
  const operator = await acceptInvitation(browser, operatorLink, "Budi Santoso");
  await test.step("upload and correct the rejected rows", async () => {
    await operator.goto("/uploads");
    await operator.locator('input[type="file"]').setInputFiles({
      name: FILENAME,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: await buildWorkbook(MESSY_ROWS)
    });
    await expect(operator.getByText("Tinjau dan koreksi baris")).toBeVisible({ timeout: 30_000 });
    await expect(operator.getByText("Menampilkan 7 dari 7 baris.")).toBeVisible();

    const confirm = operator.getByRole("button", { name: "Konfirmasi & simpan" });
    await expect(confirm).toBeDisabled();

    // Row numbers are those shown in Excel.
    await operator.getByLabel("Nama wilayah baris 7").fill("Kota Semarang");
    await operator.getByRole("button", { name: "Simpan perubahan baris 7" }).click();
    await expect(operator.getByText("3374", { exact: true })).toBeVisible();
    // Remembered names apply to everyone, so someone limited to two provinces is not offered that.
    await expect(operator.getByRole("button", { name: /^Ingat / })).toHaveCount(0);
    await operator.getByLabel("Nominal bruto baris 8").fill("900.000.000,00");
    await operator.getByRole("button", { name: "Simpan perubahan baris 8" }).click();
    await expect(operator.getByLabel("Nominal bruto baris 8")).toHaveValue("900.000.000");
    await operator.getByRole("button", { name: "Abaikan baris 10" }).click();
    await expect(operator.getByTestId("upload-save-summary")).toContainText("Akan disimpan: 5 baris · diabaikan: 1");

    // Gowa's share differs from the rule and Parepare has no amount.
    await operator.getByRole("checkbox", { name: "Setujui semua 2 peringatan" }).check();
    await confirm.click();
    await expect(operator.getByTestId("upload-phase-label")).toHaveText(/tersimpan|selesai/i, { timeout: 30_000 });
    await operator.getByRole("button", { name: "Ajukan persetujuan" }).click();
    await expect(operator.getByTestId("upload-approval-status")).toContainText("Dalam Tinjauan");
  });

  await test.step("until publication only signed-in users see the figures", async () => {
    await visitor.goto("/map");
    await expect(visitor.getByTestId("map-empty")).toBeVisible();
    await admin.goto(`/map?period=${PERIOD}`);
    await expect(admin.getByTestId("unpublished-count")).toHaveText("4");
  });

  await test.step("review, approve and publish", async () => {
    await admin.goto("/admin/approvals");
    const row = approvalRow(admin);
    await expect(row).toContainText("diunggah oleh Budi Santoso");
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

  await test.step("the uploader hears about it", async () => {
    await operator.reload();
    await operator.getByRole("button", { name: /^Pemberitahuan, \d+ belum dibaca$/ }).click();
    const messages = operator.getByRole("dialog", { name: "Pemberitahuan" });
    await messages.getByRole("link", { name: /dipublikasikan/ }).click();
    await expect(operator).toHaveURL(/\/uploads/);
  });

  const viewerLink = await invite(admin, { name: "Siti Rahma", email: "pengamat@contoh.go.id", role: "Pengamat", regions: [] });
  const viewer = await acceptInvitation(browser, viewerLink, "Siti Rahma");
  await signOutAndIn(viewer, "Siti Rahma", "pengamat@contoh.go.id");
  await test.step("the same total shows on the map and in analytics", async () => {
    await viewer.goto(`/map?period=${PERIOD}`);
    await expect(viewer.locator(".leaflet-interactive").first()).toBeVisible();
    await viewer.getByRole("radio", { name: "Tabel" }).click();
    await expect(viewer.getByRole("row", { name: /Kota Makassar/ }).first()).toContainText("Rp 3 M");
    await expect(viewer.getByTestId("kpi-gross")).toHaveText("Rp 5,9 M");
    await expect(viewer.getByTestId("unpublished-count")).toHaveText("0");

    // The rule applied: 30% of PKB, not the national 15%.
    await viewer.getByRole("combobox", { name: "Jenis penerimaan" }).selectOption({ label: "PKB" });
    await expect(viewer.getByTestId("kpi-gross")).toHaveText("Rp 500 jt");
    await expect(viewer.getByTestId("kpi-cut")).toHaveText("Rp 150 jt");

    const overview = viewer.waitForResponse((response) => response.url().includes("/analytics/overview") && response.ok());
    await viewer.goto(`/analytics?period=${PERIOD}`);
    expect(JSON.stringify(await (await overview).json())).toContain(String(TOTAL));
    await expect(viewer.locator("main")).toContainText(/Rp 5,9 M/);

    // Each choice is a name that app and server have to share, which mocks cannot tell.
    const ranking = viewer.getByRole("combobox", { name: /^Peringkat/ });
    for (const criterion of ["Rata-rata bulanan", "Pencapaian target", "Pertumbuhan", "Surplus", "Defisit", "Total"]) {
      await ranking.selectOption({ label: criterion });
      await expect(viewer.getByText(`Kabupaten/kota menurut ${criterion.toLowerCase()}`)).toBeVisible();
    }
    const basis = viewer.getByRole("combobox", { name: /^Basis nominal/ });
    for (const name of ["Bagian provinsi", "Netto", "Bruto"]) {
      await basis.selectOption({ label: name });
      await expect(viewer.getByText(`Setoran diterima (${name.toLowerCase()})`)).toBeVisible();
    }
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
    expect(cells).toContain(PKB);
    const regions = workbook.getWorksheet("Rincian Wilayah")!;
    const parepare = regions.getColumn(2).values.indexOf("Kota Parepare");
    expect(regions.getRow(parepare).getCell(4).value).toBe("Belum lapor");

    const pdf = await exportReport(viewer, "pdf");
    // Drawn by the browser on the server, with map and charts.
    expect(pdf.toString("latin1")).toContain("Skia/PDF");
    await writeFile(test.info().outputPath("laporan.pdf"), pdf);
  });

  await test.step("a template puts the report on the agency's paper", async () => {
    await admin.goto("/admin/report-builder");
    await admin.getByLabel("Nama templat").fill("Laporan Triwulan");
    await admin.getByLabel("Nama instansi").fill("BPKAD Sulawesi Selatan");
    await admin.getByLabel("Nama pejabat").fill("Siti Aminah");
    await expect(admin.getByTestId("template-preview")).toContainText("BPKAD Sulawesi Selatan");
    await admin.getByRole("button", { name: "Simpan templat" }).click();
    await expect(admin.getByText(/Templat "Laporan Triwulan" tersimpan/)).toBeVisible();

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await exportReport(admin, "excel", "Laporan Triwulan")) as never);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Sampul", "Ringkasan", "Peringkat", "Lampiran 1 Rincian Wilayah", "Lampiran 2 Belum Lapor", "Data Impor"]);
    expect(JSON.stringify(workbook.getWorksheet("Sampul")!.getSheetValues())).toContain("BPKAD Sulawesi Selatan");
    await writeFile(test.info().outputPath("laporan-templat.pdf"), await exportReport(admin, "pdf", "Laporan Triwulan"));
  });

  await test.step("the audit trail names who did what", async () => {
    await admin.goto("/admin/audit");
    const trail = admin.getByTestId("audit-log-inspector");
    await trail.getByLabel("Pengguna").selectOption({ label: "Budi Santoso (operator@contoh.go.id)" });
    await trail.getByRole("button", { name: "Terapkan filter" }).click();
    await expect(trail.getByRole("cell", { name: /^Budi Santoso/ }).first()).toBeVisible();
    await expect(trail.getByRole("cell", { name: /^Dewi Lestari/ })).toHaveCount(0);
  });

  await test.step("a public visitor sees the map without amounts", async () => {
    await visitor.goto(`/map?period=${PERIOD}`);
    await expect(visitor.locator(".leaflet-interactive").first()).toBeVisible();
    expect(await visitor.locator("body").innerText()).not.toMatch(/Rp\s*\d/);
  });

  await test.step("without a connection a person reads on in their own figures, and leaves none behind", async () => {
    const kept = () => viewer.evaluate(async () => (await caches.keys()).filter((name) => /^petakeu-data:(?!pengunjung)/.test(name)).length);
    await viewer.goto(`/map?period=${PERIOD}`);
    await expect(viewer.locator(".leaflet-interactive").first()).toBeVisible();
    const total = await viewer.getByTestId("kpi-gross").innerText();
    await viewer.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await expect.poll(kept).toBe(1);

    await viewer.context().setOffline(true);
    await viewer.reload();
    await expect(viewer.getByTestId("connection-banner")).toContainText("tersimpan pada");
    await expect(viewer.getByTestId("kpi-gross")).toHaveText(total);
    await expect(viewer.locator(".leaflet-interactive").first()).toBeVisible();

    // Leaving works without a connection too.
    await viewer.getByRole("button", { name: /^Menu akun/ }).click();
    await viewer.getByRole("menuitem", { name: "Keluar" }).click();
    await expect(viewer.getByRole("link", { name: "Masuk" })).toBeVisible();
    await expect.poll(kept).toBe(0);
    await viewer.goto("/analytics");
    await expect(viewer.getByRole("alert")).toContainText("Tidak dapat terhubung ke server");
    expect(await viewer.locator("body").innerText()).not.toMatch(/Rp\s*\d/);
    // The server hears of it as soon as it can: the cookie of the session opens nothing any more.
    await viewer.context().setOffline(false);
    await viewer.goto("/analytics");
    await expect(viewer.getByLabel("Kata sandi", { exact: true })).toBeVisible();
  });
});
