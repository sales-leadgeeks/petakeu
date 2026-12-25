import AxeBuilder from "@axe-core/playwright";

import { expect, signInAs, test } from "./fixtures";

import type { Page } from "@playwright/test";

/** What holds for each page of the app, in both themes and on a small phone. A new page belongs in this list. */
const PAGES = [
  "/map", "/map?view=tabel", "/analytics", "/alerts", "/reports", "/reports?tab=jadwal", "/uploads", "/bantuan?panduan=admin", "/about", "/profile",
  "/admin/audit", "/admin/report-builder", "/admin/approvals", "/admin/targets", "/admin/fiscal-rules", "/admin/users", "/admin/region-aliases", "/admin/integrations", "/admin/failed-work"
];
const SIGNED_OUT = ["/login", "/forgot-password", "/reset-password#token=reset-ok", "/accept-invite#token=invite-ok", "/login/sso"];

/**
 * With the wheel, as people do. Playwright brings whatever it clicks into view by
 * itself, also in a box that nobody else can scroll, so no other test notices.
 */
async function scrollsToItsEnd(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.mouse.move(width * 0.7, height * 0.6);
  await expect(async () => {
    await page.mouse.wheel(0, 100_000);
    const hidden = await page.evaluate(() => {
      const main = document.querySelector("#main-content") ?? document.scrollingElement!;
      const cut = [...main.querySelectorAll("*")].filter((element) => {
        const style = getComputedStyle(element);
        return style.overflowY === "hidden" && element.scrollHeight - element.clientHeight > 40 && element.clientHeight > 100 && !element.closest(".leaflet-container, [data-testid=template-preview]") && !element.querySelector("[data-testid=template-preview]");
      });
      return { below: Math.round(main.scrollHeight - main.clientHeight - main.scrollTop), cut: cut.map((element) => element.className) };
    });
    expect(hidden, `${width} px`).toEqual({ below: expect.any(Number) as number, cut: [] });
    expect(hidden.below, `pixels below that cannot be reached at ${width} px`).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 10_000 });
}

/** Buttons of a table that only show after scrolling it sideways, which nobody does who does not know of them. A table with a column for each month is wide by nature. */
const hiddenButtons = (page: Page) => page.evaluate(() => [...document.querySelectorAll("#main-content table:not([data-wide]) :is(button, a)")].flatMap((element) => {
  const frame = element.closest("table")!.parentElement!.getBoundingClientRect();
  const { left, right, width } = element.getBoundingClientRect();
  return width > 0 && (right > frame.right + 1 || left < frame.left - 1) ? [element.textContent || element.getAttribute("aria-label")] : [];
}));

test.describe("every page", () => {
  for (const path of [...PAGES, "/uploads?tab=riwayat"]) {
    test(`${path} shows the buttons of its tables on a laptop`, async ({ page }) => {
      await signInAs(page, "admin");
      await page.setViewportSize({ width: 1440, height: 800 });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(await hiddenButtons(page)).toEqual([]);
      await page.setViewportSize({ width: 1280, height: 800 });
      await expect.poll(() => hiddenButtons(page)).toEqual([]);
    });
  }

  for (const path of [...PAGES, ...SIGNED_OUT]) {
    test(`${path} is accessible in light and dark, and fits a phone`, async ({ page }) => {
      // Whoever is signed in is led away from these pages.
      await signInAs(page, SIGNED_OUT.includes(path) ? { sub: "anonymous", role: "public" } : "admin");
      for (const theme of ["light", "dark"]) {
        await page.addInitScript((value) => window.localStorage.setItem("petakeu-theme", value), theme);
        // The same address with a # in it would not load again.
        await page.goto("about:blank");
        await page.goto(path);
        // The preview of a report has a title of its own, on paper that nobody can enter.
        await expect(page.locator("h1:not([inert] *)")).toHaveCount(1);
        await page.waitForLoadState("networkidle");
        // An address that does not exist leads to the map, which would be checked in its place.
        expect(new URL(page.url()).pathname).toBe(path.split(/[?#]/)[0]);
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
      await scrollsToItsEnd(page, 1280, 720);
      await scrollsToItsEnd(page, 360, 760);
      const wide = await page.evaluate(() => {
        const main = document.querySelector("main") ?? document.body;
        return main.scrollWidth - main.clientWidth;
      });
      expect(wide, "pixels that stick out at 360 px").toBeLessThanOrEqual(0);
    });
  }

  test("the top bar holds everything on one line at any width", async ({ page }) => {
    await signInAs(page, "admin");
    // The widest case: a locked month that is not complete.
    await page.route(/\/api\/(v1\/)?analytics\/overview/, async (route) => {
      const answer = (await (await route.fetch()).json()) as { data: { kpis: Record<string, number> } };
      Object.assign(answer.data.kpis, { reportingCoverage: 0.4, reportingSubmitted: 2, reportingExpected: 514 });
      await route.fulfill({ json: answer });
    });
    await page.goto("/map");
    for (const width of [360, 640, 768, 1024, 1280, 1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const bar = await page.locator("header").first().evaluate((header) => ({
        overflow: header.scrollWidth - header.clientWidth,
        tall: [...header.querySelectorAll("button, [data-testid=data-freshness], [data-testid=coverage-badge], [data-testid=period-locked-badge]")].filter((element) => element.getBoundingClientRect().height > 48).map((element) => element.textContent)
      }));
      expect(bar, `${width} px`).toEqual({ overflow: 0, tall: [] });
    }
  });
});
