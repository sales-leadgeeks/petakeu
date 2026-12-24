import { expect, signInAs, test, type Page } from "./fixtures";

/**
 * Browser release-hardening coverage for the shell that is mounted by the
 * current Vite app.
 */

async function uploadControlCount(page: Page) {
  const uploadButtons = await page.getByRole("button", { name: /unggah|upload/i }).count();
  const fileInputs = await page.locator('input[type="file"]').count();
  return uploadButtons + fileInputs;
}

test.describe("release-hardening browser contracts", () => {
  test("initializes the map and renders the first feature without fixed sleeps", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "Dasbor Intelijen Fiskal Daerah" })).toBeVisible();
    await expect(page.getByText("Peta Panas Realisasi Spasial", { exact: true })).toBeVisible();
    await expect(page.getByText("Memuat Peta Spasial...", { exact: true })).toBeHidden();
    await expect(page.locator(".leaflet-container")).toBeVisible();
    await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
  });

  test("toggles the mounted map legend layer without losing the map", async ({ page }) => {
    await page.goto("/");

    const closeLegend = page.getByRole("button", { name: "Tutup legenda" });
    await expect(closeLegend).toBeVisible();
    await closeLegend.click();

    await expect(page.getByRole("button", { name: "Buka legenda" })).toBeVisible();
    await expect(page.getByText("Q1", { exact: true }).first()).toBeHidden();
    await expect(page.locator(".leaflet-container")).toBeVisible();

    await page.getByRole("button", { name: "Buka legenda" }).click();
    await expect(page.getByText("Q1", { exact: true }).first()).toBeVisible();
  });

  test("@mocked selects a region and keeps it in the URL", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?period=2025-08");

    await page.getByRole("button", { name: /Denpasar/ }).first().click();
    await expect.poll(() => new URL(page.url()).searchParams.get("region")).toMatch(/Denpasar/);
    await expect(page.getByRole("heading", { level: 2, name: /Denpasar/ })).toBeVisible();
  });

  test("@mocked picking a region in the command palette stays on the map and keeps the period", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?period=2025-07");
    await page.getByRole("button", { name: /Cari Wilayah \/ Provinsi/ }).click();

    await page.getByPlaceholder("Ketik perintah atau cari...").fill("Surabaya");
    await page.getByRole("dialog").getByRole("button", { name: /Surabaya/ }).first().click();

    await expect.poll(() => new URL(page.url()).searchParams.get("region")).toMatch(/Surabaya/);
    const url = new URL(page.url());
    expect(url.pathname).toBe("/map");
    expect(url.searchParams.get("period")).toBe("2025-07");
    await expect(page.getByRole("heading", { level: 2, name: /Surabaya/ })).toBeVisible();
  });

  test("downloads the existing CSV template through the browser download contract", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Unggah Data Excel", exact: true }).click();

    const templateButton = page.getByRole("button", { name: "Unduh Templat CSV", exact: true });
    await expect(templateButton).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await templateButton.click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe("template_laporan_petakeu.csv");
  });

  test("hides amounts and uploads from the public role and shows them to an operator", async ({ browser }) => {
    const main = async (role: "public" | "operator") => {
      const page = await (await browser.newContext()).newPage();
      await signInAs(page, role);
      await page.goto("/map");
      await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
      return page;
    };

    const publicPage = await main("public");
    expect(await publicPage.locator("body").innerText()).not.toMatch(/Rp\s*\d/i);
    expect(await uploadControlCount(publicPage)).toBe(0);

    const operatorPage = await main("operator");
    await expect(operatorPage.locator("main")).toContainText(/Rp\s*\d/);
    expect(await uploadControlCount(operatorPage)).toBeGreaterThan(0);
    await publicPage.context().close();
    await operatorPage.context().close();
  });
});
