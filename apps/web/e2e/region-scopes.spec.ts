import { test, expect, type Page } from "./fixtures";

/**
 * Region-scoped operator accounts (MSW mode). The mock layer only decodes the
 * token, so a locally minted unsigned JWT carries `sub` and role. The MSW
 * `scopesStore` is seeded with `operator-jatim` -> Jawa Timur; `operator-demo`
 * (creator of the seeded approval) starts unscoped.
 */
function unsignedJwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.`;
}

async function useToken(page: Page, claims: Record<string, unknown>) {
  await page.addInitScript((token) => {
    window.localStorage.setItem("petakeu.access_token", token);
  }, unsignedJwt(claims));
}

test.describe("Cakupan wilayah operator", () => {
  test("admin sees the unscoped badge and warning, assigns a scope, and the badge flips", async ({ page }) => {
    await useToken(page, { sub: "admin-e2e", role: "admin" });
    await page.goto("/admin/region-scopes");
    await expect(page.getByRole("heading", { name: "Cakupan wilayah operator" })).toBeVisible();

    const row = page.getByTestId("scope-row").filter({ hasText: "operator-demo" });
    const badge = row.getByTestId("scope-badge");
    await expect(badge).toHaveAttribute("data-scoped", "false");
    await expect(badge).toHaveText("Belum dibatasi — akses semua wilayah");
    await expect(page.getByTestId("unscoped-warning")).toContainText("1 operator belum dibatasi dan dapat mengubah data semua wilayah");

    await row.getByRole("button", { name: "Atur cakupan operator-demo" }).click();
    const drawer = page.getByRole("dialog", { name: "Atur cakupan wilayah" });
    await expect(drawer.getByTestId("drawer-unscoped")).toBeVisible();
    await drawer.getByRole("checkbox", { name: "Jawa Barat" }).check();
    await drawer.getByRole("button", { name: "Simpan" }).click();
    // The save is gated by a non-destructive confirmation (the drawer is hidden while it is open).
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Simpan cakupan (1 wilayah)?");
    await confirm.getByRole("button", { name: "Simpan" }).click();
    await expect(confirm).toBeHidden();
    await expect(drawer).toBeHidden();

    await expect(badge).toHaveAttribute("data-scoped", "true");
    await expect(badge).toHaveText("Dibatasi: 1 wilayah");
    await expect(page.getByTestId("unscoped-warning")).toHaveCount(0);
  });

  test("saving an empty scope needs the explicit 'akses semua wilayah' confirmation; Batal keeps the scope untouched", async ({ page }) => {
    await useToken(page, { sub: "admin-e2e", role: "admin" });
    await page.goto("/admin/region-scopes");
    const row = page.getByTestId("scope-row").filter({ hasText: "operator-demo" });
    await row.getByRole("button", { name: "Atur cakupan operator-demo" }).click();
    const drawer = page.getByRole("dialog", { name: "Atur cakupan wilayah" });
    await drawer.getByRole("button", { name: "Simpan" }).click();

    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Beri akses semua wilayah?");
    await confirm.getByRole("button", { name: "Batal" }).click();
    await expect(confirm).toBeHidden();
    await expect(drawer).toBeVisible();
    await expect(row.getByTestId("scope-badge")).toHaveAttribute("data-scoped", "false");
  });

  test("a non-admin gets the forbidden page on /admin/region-scopes", async ({ page }) => {
    await useToken(page, { sub: "operator-jatim", role: "operator" });
    await page.goto("/admin/region-scopes");
    await expect(page.getByRole("heading", { name: "Anda tidak memiliki akses ke halaman ini" })).toBeVisible();
  });

  test("a scoped operator sees the upload notice and gets the 403 message confirming an out-of-scope upload", async ({ page }) => {
    await useToken(page, { sub: "operator-jatim", role: "operator" });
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
});
