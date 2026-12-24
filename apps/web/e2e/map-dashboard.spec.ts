import { clearMockFailure, expect, failMock, signInAs, test } from "./fixtures";

/** `/map` states against the MSW scenario data (`?scenario=`). */
test.describe("Dasbor peta", () => {
  test("shows the map, legend and the top region's detail", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map");

    await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Tutup legenda" })).toBeVisible();
    // With nothing selected the panel describes the region with the highest value.
    await expect(page.getByText("Wilayah Dipilih")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: /Jakarta/ })).toBeVisible();
  });

  test("switching the period updates the URL and the figures", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?period=2025-08");
    const infoCard = page.getByText("Wilayah Dipilih").locator("xpath=ancestor::*[contains(., 'Rp')][1]");
    await expect(infoCard).toContainText("Rp");
    const before = await infoCard.innerText();

    await page.getByRole("combobox", { name: "Pilih periode" }).click();
    await page.getByRole("option", { name: "Jul 2025" }).click();

    await expect(page).toHaveURL(/period=2025-07/);
    await expect.poll(() => infoCard.innerText()).not.toBe(before);
  });

  test("explains an empty data set instead of drawing a map", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?scenario=empty");

    await expect(page.getByText("Belum ada data untuk periode ini.").first()).toBeVisible();
    await expect(page.locator(".leaflet-interactive")).toHaveCount(0);
  });

  test("a failed load shows an error and recovers on retry", async ({ page }) => {
    await signInAs(page, "viewer");
    await failMock(page, "choropleth");
    await page.goto("/map");

    // React Query retries three times with backoff before reporting the failure.
    const retry = page.locator("main").getByRole("button", { name: "Coba lagi" }).first();
    await expect(retry).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".leaflet-interactive")).toHaveCount(0);

    await clearMockFailure(page);
    await retry.click();
    await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
  });
});
