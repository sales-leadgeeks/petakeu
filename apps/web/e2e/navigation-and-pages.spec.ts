import { test, expect, SCREENSHOT_DIR, signInAs } from "./fixtures";
import path from "path";


test("a new page starts at its top, and going back returns to where it was left", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/bantuan");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const top = () => page.locator("#main-content").evaluate((main) => Math.round(main.scrollTop));
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 700);
  await expect.poll(top).toBe(700);
  await page.getByRole("button", { name: "Analitik Eksekutif" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kinerja penerimaan daerah");
  expect(await top()).toBe(0);
  await page.goBack();
  await expect.poll(top).toBe(700);
});

test.describe("Navigation and Page Layout Visual Tests", () => {
  test("should load Map Page by default and capture screenshot", async ({ page }, testInfo) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Verify Map Page elements are present
    await expect(page.getByRole("combobox", { name: "Pilih periode" })).toBeVisible();

    // Take screenshot of default Map Page
    const screenshotPath = path.join(SCREENSHOT_DIR, `01-map-page-${testInfo.project.name}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
  });

  test("should navigate to Upload Page and capture screenshot", async ({ page }, testInfo) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Click Unggah tab
    const uploadBtn = page.getByRole("button", { name: "Unggah" }).first();
    await uploadBtn.click();

    // Verify Upload Page elements
    await expect(page.getByText("Tarik berkas Excel / CSV ke area ini")).toBeVisible();

    // Take screenshot of Upload Page
    const screenshotPath = path.join(SCREENSHOT_DIR, `02-upload-page-${testInfo.project.name}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
  });

  test("should navigate to Reports Page and capture screenshot", async ({ page }, testInfo) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Click Laporan tab
    const reportsBtn = page.getByRole("button", { name: "Laporan" }).first();
    await reportsBtn.click();

    // Verify Metrics and Charts are present
    await expect(page.getByText("Wilayah Melapor")).toBeVisible();
    await expect(page.getByText("Total Bruto", { exact: true })).toBeVisible();

    // Take screenshot of Reports Page
    const screenshotPath = path.join(SCREENSHOT_DIR, `03-reports-page-${testInfo.project.name}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
  });

  test("should navigate to About Page and capture screenshot", async ({ page }, testInfo) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Click Tentang tab
    const aboutBtn = page.getByRole("button", { name: "Tentang" }).first();
    await aboutBtn.click();

    // Verify About Page elements
    await expect(page.getByText("Platform Internal").first()).toBeVisible();

    // Take screenshot of About Page
    const screenshotPath = path.join(SCREENSHOT_DIR, `04-about-page-${testInfo.project.name}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
  });

  test("should toggle sidebar collapse state", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const sidebar = page.getByTestId("desktop-sidebar-wrapper").locator("aside");
    await expect(sidebar).toHaveClass(/w-72/);

    // Trigger sidebar toggle via browser dispatchEvent for React state update
    await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="desktop-sidebar-wrapper"] [data-testid="sidebar-toggle-button"]') as HTMLButtonElement;
      if (btn) btn.click();
    });

    // Verify sidebar collapses to w-20
    await expect(sidebar).toHaveClass(/w-20/);
  });
});
