import AxeBuilder from "@axe-core/playwright";

import { expect, signInAs, test } from "./fixtures";

/** What holds for each page of the app, in both themes and on a small phone. A new page belongs in this list. */
const PAGES = [
  "/map", "/map?view=tabel", "/analytics", "/alerts", "/reports", "/reports?tab=jadwal", "/uploads", "/bantuan?panduan=admin", "/about", "/profile",
  "/admin/audit", "/admin/report-builder", "/admin/approvals", "/admin/targets", "/admin/fiscal-rules", "/admin/users", "/admin/region-aliases", "/admin/integrations", "/admin/failed-work"
];
const SIGNED_OUT = ["/login", "/login/forgot"];

test.describe("every page", () => {
  for (const path of [...PAGES, ...SIGNED_OUT]) {
    test(`${path} is accessible in light and dark, and fits a phone`, async ({ page }) => {
      if (!SIGNED_OUT.includes(path)) await signInAs(page, "admin");
      for (const theme of ["light", "dark"]) {
        await page.addInitScript((value) => window.localStorage.setItem("petakeu-theme", value), theme);
        await page.goto(path);
        // The preview of a report has a title of its own, on paper that nobody can enter.
        await expect(page.locator("h1:not([inert] *)")).toHaveCount(1);
        await page.waitForLoadState("networkidle");
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(violations.filter(({ impact }) => impact === "serious" || impact === "critical").map(({ id, nodes }) => `${theme} ${id}: ${nodes.map((node) => node.target).join(" | ")}`)).toEqual([]);
        // Nothing keeps a light surface in the dark.
        if (theme === "dark") {
          const light = await page.evaluate(() =>
            [...document.querySelectorAll("main *")].filter((element) => {
              if (element.closest("[data-testid=template-preview], .leaflet-container")) return false;
              const { width, height } = element.getBoundingClientRect();
              const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
              canvas.fillStyle = getComputedStyle(element).backgroundColor;
              canvas.fillRect(0, 0, 1, 1);
              const [red, green, blue, alpha] = canvas.getImageData(0, 0, 1, 1).data;
              return width > 40 && height > 16 && alpha > 128 && Math.min(red, green, blue) > 200;
            }).map((element) => element.className)
          );
          expect(light).toEqual([]);
        }
      }
      await page.setViewportSize({ width: 360, height: 760 });
      const wide = await page.evaluate(() => {
        const main = document.querySelector("main") ?? document.body;
        return main.scrollWidth - main.clientWidth;
      });
      expect(wide, "pixels that stick out at 360 px").toBeLessThanOrEqual(0);
    });
  }
});
