import { test, expect, signInAs } from "./fixtures";

/** Accounts, roles and regions (MSW mode). `operator-jatim` may only work on Jawa Timur. */
test.describe("Pengguna", () => {
  test("an admin invites an operator for one region and hands over the link", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await signInAs(page, { sub: "admin-demo", role: "admin" });
    await page.goto("/admin/users");
    await page.getByRole("button", { name: "Undang pengguna" }).click();
    const panel = page.getByRole("dialog", { name: "Undang pengguna" });
    await panel.getByLabel("Nama lengkap").fill("Rina Wulandari");
    await panel.getByLabel("Email").fill("pengamat@contoh.go.id");
    // Nothing chosen yet: an operator must not get all regions by accident.
    await expect(panel.getByRole("button", { name: "Kirim undangan" })).toBeDisabled();
    await panel.getByLabel("Cari wilayah").fill("surabaya");
    await panel.getByRole("checkbox", { name: /Surabaya/ }).check();
    await panel.getByRole("button", { name: "Kirim undangan" }).click();
    await expect(panel.getByRole("alert")).toHaveText("Email ini sudah memiliki akun");

    await panel.getByLabel("Email").fill("rina@contoh.go.id");
    await panel.getByRole("button", { name: "Kirim undangan" }).click();
    const link = page.getByRole("dialog", { name: "Undangan siap dibagikan" });
    await expect(link.getByLabel("Tautan")).toHaveValue(/\/accept-invite#token=/);
    await link.getByRole("button", { name: "Salin tautan" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("/accept-invite#token=");
    await link.getByRole("button", { name: "Tutup panel" }).click();

    const row = page.getByTestId("invite-row");
    await expect(row).toContainText("rina@contoh.go.id · Operator · Kota Surabaya");
    await row.getByRole("button", { name: "Batalkan undangan Rina Wulandari" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Batalkan undangan" }).click();
    await expect(row).toHaveCount(0);
  });

  test("role, regions and status can be changed, but not one's own", async ({ page }) => {
    await signInAs(page, { sub: "admin-demo", role: "admin" });
    await page.goto("/admin/users");
    await expect(page.getByText("1 operator dapat mengubah data semua wilayah")).toBeVisible();
    const row = page.getByTestId("user-row").filter({ hasText: "Budi Santoso" });
    await row.getByRole("button", { name: "Kelola Budi Santoso" }).click();
    const panel = page.getByRole("dialog", { name: "Budi Santoso" });
    await panel.getByRole("radio", { name: "Wilayah tertentu" }).check();
    await expect(panel.getByRole("button", { name: "Simpan akses" })).toBeDisabled();
    await panel.getByRole("checkbox", { name: "Jawa Barat" }).check();
    await panel.getByRole("button", { name: "Simpan akses" }).click();
    await expect(row).toContainText("Jawa Barat");

    await row.getByRole("button", { name: "Kelola Budi Santoso" }).click();
    await panel.getByLabel("Email").fill("pengamat@contoh.go.id");
    await panel.getByRole("button", { name: "Simpan akses" }).click();
    await expect(panel.getByRole("alert")).toHaveText("Email ini sudah memiliki akun");
    await panel.getByLabel("Email").fill("budi.santoso@contoh.go.id");
    await panel.getByRole("button", { name: "Simpan akses" }).click();
    await expect(row).toContainText("budi.santoso@contoh.go.id");
    await expect(page.getByText("operator dapat mengubah data semua wilayah")).toHaveCount(0);

    await row.getByRole("button", { name: "Kelola Budi Santoso" }).click();
    await panel.getByRole("button", { name: "Nonaktifkan akun" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Nonaktifkan" }).click();
    await expect(row).toContainText("Nonaktif");
    await panel.getByRole("button", { name: "Tutup panel" }).click();
    await page.getByLabel("Saring menurut status").selectOption("aktif");
    await expect(row).toHaveCount(0);

    await page.getByRole("button", { name: "Kelola Dewi Lestari" }).click();
    const own = page.getByRole("dialog", { name: "Dewi Lestari" });
    await expect(own.getByRole("radio", { name: /Operator/ })).toBeDisabled();
    await expect(own.getByRole("button", { name: "Nonaktifkan akun" })).toHaveCount(0);
    await expect(own.getByRole("button", { name: "Atur ulang kata sandi" })).toHaveCount(0);
  });

  test("a scoped operator sees the upload notice and gets the 403 message confirming an out-of-scope upload", async ({ page }) => {
    await signInAs(page, { sub: "operator-jatim", role: "operator" });
    await page.goto("/uploads");
    await expect(page.getByTestId("upload-scope-notice")).toHaveText("Anda hanya dapat mengunggah data untuk: Jawa Timur");

    // The mock upload stages one Cilacap (Jawa Tengah) row: outside the Jawa Timur scope.
    await page.locator('input[type="file"]').setInputFiles({
      name: "laporan-di-luar-cakupan.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("kode_bps,nama_wilayah,periode,nominal,sumber\n3301,Cilacap,2024-09,1500000000,PAD\n")
    });

    await expect(page.getByTestId("upload-scope-warning")).toBeVisible({ timeout: 15_000 });
    const confirmButton = page.getByRole("button", { name: "Konfirmasi & simpan" });
    await expect(confirmButton).toBeEnabled();
    await confirmButton.click();
    await expect(page.getByTestId("upload-confirm-error")).toHaveText("Anda tidak memiliki akses untuk wilayah: Cilacap");
  });

  test("an admin resets the second step for someone who lost their phone", async ({ page }) => {
    await signInAs(page, { sub: "admin-demo", role: "admin" });
    await page.goto("/admin/users");
    const row = page.getByTestId("user-row").filter({ hasText: "Rudi Hartono" });
    await expect(row).toContainText("Dua langkah");
    await row.getByRole("button", { name: "Kelola Rudi Hartono" }).click();
    await page.getByRole("dialog", { name: "Rudi Hartono" }).getByRole("button", { name: "Atur ulang dua langkah" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Atur ulang" }).click();
    await expect(row).not.toContainText("Dua langkah");
  });

  test("someone limited to a province is told what the figures cover", async ({ page }) => {
    await signInAs(page, { sub: "operator-jatim", role: "operator" });
    for (const path of ["/map", "/analytics", "/reports"]) {
      await page.goto(path);
      await expect(page.getByTestId("scope-notice")).toContainText("wilayah kerja Anda: Jawa Timur");
    }
    await signInAs(page, { sub: "operator-demo", role: "operator" });
    await page.goto("/map");
    await expect(page.getByTestId("kpi-regions")).toBeVisible();
    await expect(page.getByTestId("scope-notice")).toHaveCount(0);
  });
});
