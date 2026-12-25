import { expect, signInAs, test } from "./fixtures";

test("an admin gives another system a key and a webhook", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/admin/integrations");
  await expect(page.getByTestId("api-key-row")).toHaveCount(2);

  await page.getByRole("button", { name: "Buat kunci" }).click();
  await page.getByLabel("Nama sistem").fill("Portal Satu Data");
  await page.getByRole("dialog").getByRole("button", { name: "Buat kunci" }).click();
  await expect(page.getByRole("dialog", { name: "Kunci Portal Satu Data siap" }).getByLabel("Kunci API")).toHaveValue(/^petakeu_/);
  await page.getByRole("button", { name: "Tutup panel" }).click();
  await expect(page.getByTestId("api-key-row").first()).toContainText("Portal Satu Data");

  await page.getByRole("button", { name: "Cabut kunci Portal Satu Data" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cabut kunci" }).click();
  await expect(page.getByTestId("api-key-row").filter({ hasText: "Portal Satu Data" })).toContainText("Dicabut");

  await page.getByRole("button", { name: "Tambah webhook" }).click();
  await page.getByLabel("Nama sistem").fill("Portal Satu Data");
  await page.getByLabel("Alamat").fill("https://portal.contoh.go.id/petakeu");
  await page.getByRole("dialog").getByRole("button", { name: "Tambah webhook" }).click();
  await expect(page.getByLabel("Rahasia webhook")).toHaveValue(/^whsec_/);
  await page.getByRole("button", { name: "Tutup panel" }).click();
  await page.getByRole("button", { name: "Uji Portal Satu Data" }).click();
  await expect(page.getByRole("list", { name: "Panggilan terakhir ke Portal Satu Data" })).toContainText("DiterimaUji coba");
});
