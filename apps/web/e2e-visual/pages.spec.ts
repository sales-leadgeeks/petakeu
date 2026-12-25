import { expect, signInAs, test } from "../e2e/fixtures";

/** Main pages as they are meant to look. After an intended change: `pnpm test:visual --update`, then look at each picture. */
const PAGES = [
  ["masuk", "/login"], ["peta", "/map"], ["peta-tabel", "/map?view=tabel"], ["analitik", "/analytics"], ["peringatan", "/alerts"], ["laporan", "/reports"], ["unggah", "/uploads"],
  ["riwayat-unggahan", "/uploads?tab=riwayat"], ["persetujuan", "/admin/approvals"], ["penyusun-laporan", "/admin/report-builder"], ["pengguna", "/admin/users"], ["bantuan", "/bantuan"]
] as const;
/** Taller than such screens are, because a page scrolls within its frame and only what is in view is drawn. */
const VIEWS = [
  { name: "laptop", width: 1366, height: 1700, theme: "light" },
  { name: "laptop-gelap", width: 1366, height: 1700, theme: "dark" },
  { name: "ponsel", width: 390, height: 2200, theme: "light" }
] as const;

for (const view of VIEWS) {
  test.describe(view.name, () => {
    test.use({ viewport: { width: view.width, height: view.height } });
    for (const [name, path] of PAGES) {
      test(name, async ({ page }) => {
        await signInAs(page, path === "/login" ? "public" : { sub: "admin-demo", role: "admin" });
        await page.addInitScript((theme) => localStorage.setItem("petakeu-theme", theme), view.theme);
        // Dates on the pages, and the months that are late, depend on today.
        await page.clock.setFixedTime(new Date("2026-12-25T03:00:00Z"));
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator(".animate-pulse, .animate-spin, [aria-busy=true]")).toHaveCount(0);
        await expect(page).toHaveScreenshot(`${name}-${view.name}.png`);
      });
    }
  });
}
