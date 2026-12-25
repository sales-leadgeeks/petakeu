import { test, expect } from "./fixtures";


test.describe("Reports Summary & About Documentation Features", () => {
  test("should render Reports Summary with API-driven metric cards", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Click Laporan tab
    const reportsBtn = page.getByRole("button", { name: "Laporan" }).first();
    await reportsBtn.click();

    // Verify key metrics cards
    await expect(page.getByText("Wilayah Melapor")).toBeVisible();
    await expect(page.getByText("Total Bruto", { exact: true })).toBeVisible();
    // The cards and the total row of the table are the same figures.
    const total = await page.getByTestId("province-total-row").getByRole("cell").first().innerText();
    await expect(page.getByText("Total Bruto", { exact: true }).locator("xpath=../..")).toContainText(total);
    // The hardcoded province breakdown is gone.
    await expect(page.getByText("3.340.000.000", { exact: false })).toHaveCount(0);
  });

  test("the about page tells readers where figures come from, and nothing about libraries", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Click Tentang tab
    const aboutBtn = page.getByRole("button", { name: "Tentang" }).first();
    await aboutBtn.click();

    await expect(page.getByText("Asal angka")).toBeVisible();
    await expect(page.locator("section", { has: page.getByRole("heading", { level: 1 }) })).not.toContainText(/React|PostGIS|Redis|Platform internal/i);
    await expect(page.getByText("aturan bagi hasil yang berlaku", { exact: false })).toBeVisible();
    // No fabricated telemetry card (there is no API for these figures).
    await expect(page.getByText("Status Performa & Infrastruktur Telemetri")).toHaveCount(0);
    await expect(page.getByText("24 ms")).toHaveCount(0);
  });

  test("should test mobile view responsive layout and sidebar drawer navigation", async ({ page }) => {
    // Force mobile viewport size
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Verify mobile hamburger / toggle menu button exists
    const menuBtn = page.getByRole("button", { name: "Buka navigasi" });
    await expect(menuBtn).toBeVisible();


    // Open mobile sidebar drawer
    await menuBtn.click();
    await expect(page.getByTestId("mobile-sidebar-drawer")).toBeVisible();
  });
});
