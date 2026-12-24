import { test, expect, SCREENSHOT_DIR } from "./fixtures";
import path from "path";


test.describe("Reports Summary & About Documentation Features", () => {
  test("should render Reports Summary with API-driven metric cards", async ({ page }, testInfo) => {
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

    // Take high-resolution screenshot of Reports Summary
    const screenshotPath = path.join(SCREENSHOT_DIR, `12-reports-summary-cards-and-chart-${testInfo.project.name}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
  });

  test("should render About Page documentation and system features", async ({ page }, testInfo) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Click Tentang tab
    const aboutBtn = page.getByRole("button", { name: "Tentang" }).first();
    await aboutBtn.click();

    // Verify system architecture items
    await expect(page.getByText("Platform Internal").first()).toBeVisible();
    await expect(page.getByText("aturan bagi hasil yang berlaku", { exact: false })).toBeVisible();
    // No fabricated telemetry card (there is no API for these figures).
    await expect(page.getByText("Status Performa & Infrastruktur Telemetri")).toHaveCount(0);
    await expect(page.getByText("24 ms")).toHaveCount(0);

    // Take screenshot of About documentation
    const screenshotPath = path.join(SCREENSHOT_DIR, `13-about-system-documentation-${testInfo.project.name}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
  });

  test("should test mobile view responsive layout and sidebar drawer navigation", async ({ page }, testInfo) => {
    // Force mobile viewport size
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Verify mobile hamburger / toggle menu button exists
    const menuBtn = page.getByRole("button", { name: "Buka navigasi" });
    await expect(menuBtn).toBeVisible();

    // Take screenshot of mobile map view
    const mobileMapScreenshot = path.join(SCREENSHOT_DIR, `14-mobile-map-view-${testInfo.project.name}.png`);
    await page.screenshot({ path: mobileMapScreenshot, fullPage: true });

    // Open mobile sidebar drawer
    await menuBtn.click();
    await expect(page.getByTestId("mobile-sidebar-drawer")).toBeVisible();

    // Take screenshot of mobile sidebar drawer open
    const mobileDrawerScreenshot = path.join(SCREENSHOT_DIR, `15-mobile-sidebar-drawer-open-${testInfo.project.name}.png`);
    await page.screenshot({ path: mobileDrawerScreenshot, fullPage: true });
  });
});
