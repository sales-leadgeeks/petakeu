import { test, expect, type Page } from "./fixtures";

/**
 * Admin region-alias page (MSW mode). The MSW `aliasesStore` is seeded with
 * "Surabaya" and "Kodya Bandung" (active) and "Ujung Pandang" (inactive).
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

test.describe("Alias wilayah", () => {
  test("admin sees the sidebar entry and lists, renames, deactivates and reactivates aliases", async ({ page }) => {
    await useToken(page, { sub: "admin-e2e", role: "admin" });
    await page.goto("/map");
    const sidebar = page.getByTestId("desktop-sidebar-wrapper");
    await sidebar.getByRole("button", { name: "Alias Wilayah" }).click();
    await expect(page).toHaveURL(/\/admin\/region-aliases/);
    await expect(page.getByRole("heading", { name: "Alias nama wilayah" })).toBeVisible();

    const rows = page.getByTestId("alias-row");
    await expect(rows).toHaveCount(2);

    await page.getByRole("button", { name: "Ubah alias Surabaya" }).click();
    await page.getByLabel("Alias baru untuk Surabaya").fill("Kota Sby");
    await page.getByRole("button", { name: "Simpan" }).click();
    await expect(page.getByRole("button", { name: "Ubah alias Kota Sby" })).toBeVisible();

    await page.getByRole("button", { name: "Nonaktifkan alias Kota Sby" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText('Nonaktifkan alias "Kota Sby"?');
    await dialog.getByRole("button", { name: "Nonaktifkan" }).click();
    await expect(dialog).toBeHidden();
    await expect(rows).toHaveCount(1);

    await page.getByRole("checkbox", { name: "Tampilkan nonaktif" }).check();
    await expect(rows).toHaveCount(3);
    await page.getByRole("button", { name: "Aktifkan kembali alias Kota Sby" }).click();
    await expect(rows.filter({ hasText: "Kota Sby" }).getByTestId("alias-status")).toHaveText("Aktif");
    // The applied filter lives in the URL and survives a reload (mock data resets on reload, so only the filter is asserted).
    await expect(page).toHaveURL(/inactive=1/);
    await page.reload();
    await expect(page.getByRole("checkbox", { name: "Tampilkan nonaktif" })).toBeChecked();
  });

  test("an operator does not see the sidebar entry and gets the forbidden page on /admin/region-aliases", async ({ page }) => {
    await useToken(page, { sub: "operator-jatim", role: "operator" });
    await page.goto("/admin/region-aliases");
    await expect(page.getByRole("heading", { name: "Anda tidak memiliki akses ke halaman ini" })).toBeVisible();
    await expect(page.getByTestId("desktop-sidebar-wrapper").getByRole("button", { name: "Alias Wilayah" })).toHaveCount(0);
  });
});
