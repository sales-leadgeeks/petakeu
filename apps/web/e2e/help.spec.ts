import { expect, signInAs, test } from "./fixtures";

test.describe("Bantuan", () => {
  test("first steps lead to the guide, and stay closed after one click", async ({ page }) => {
    await signInAs(page, "operator");
    await page.goto("/map");
    const card = page.getByRole("region", { name: "Mulai di sini" });
    await expect(card.getByRole("listitem")).toHaveCount(3);
    await card.getByRole("link", { name: "Bantuan" }).click();
    await expect(page.getByRole("tab", { name: "Mengunggah data" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("link", { name: "Sesudah tersimpan" }).click();
    await expect(page.getByRole("heading", { name: "Sesudah tersimpan" })).toBeInViewport();

    await page.goto("/map");
    await card.getByRole("button", { name: "Tutup langkah pertama" }).click();
    await page.reload();
    await expect(page.getByTestId("kpi-gross")).toBeVisible();
    await expect(card).toHaveCount(0);
  });

  test("a figure explains its own name and leads to all terms", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map");
    await page.getByRole("button", { name: "Penjelasan: Bagian provinsi" }).click();
    await expect(page.getByRole("dialog", { name: "Bagian provinsi" })).toContainText("aturan bagi hasil");
    await page.getByRole("link", { name: "Semua istilah" }).click();
    await expect(page.getByRole("heading", { name: "Istilah" })).toBeInViewport();
  });
});
