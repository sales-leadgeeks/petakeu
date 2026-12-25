import AxeBuilder from "@axe-core/playwright";

import { expect, type Locator, type Page, signInAs, test } from "./fixtures";

/**
 * R5 release gates for the routed shell.
 *
 * These checks exercise the browser-facing contracts only.
 */

const primaryRoutes = [
  { path: "/map", label: "Peta Panas" },
  { path: "/analytics", label: "Analitik Eksekutif" },
  { path: "/reports", label: "Ringkasan Laporan" },
  { path: "/uploads", label: "Unggah Data Excel" },
  { path: "/about", label: "Tentang Petakeu" }
] as const;

function pathname(page: Page): string {
  return new URL(page.url()).pathname.replace(/\/$/, "") || "/";
}

function visibleNavControl(page: Page, label: string): Locator {
  // The desktop and mobile shells both render navigation. Selecting visible
  // controls keeps this deterministic at all three configured viewports.
  return page.locator("a:visible, button:visible").filter({ hasText: label }).first();
}

async function waitForRouteShell(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect.poll(() => pathname(page), { timeout: 10_000 }).toBe(path);
  await expect(page.locator("main").first()).toBeVisible();
  await expect(page.locator("main").first().getByRole("heading").first()).toBeVisible();
}

test.describe("R5 routed shell and responsive release gates", () => {
  for (const route of primaryRoutes) {
    test(`${route.path} supports direct entry, refresh, and a semantic page shell`, async ({
      page
    }) => {
      await waitForRouteShell(page, route.path);

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect.poll(() => pathname(page), { timeout: 10_000 }).toBe(route.path);
      await expect(page.locator("header").first()).toBeVisible();
      await expect(page.locator("main").first()).toBeVisible();
      await expect(page.locator("main").first().getByRole("heading").first()).toBeVisible();
    });
  }

  test("primary navigation updates the URL and browser history", async ({ page }) => {
    await waitForRouteShell(page, "/map");

    const mobileMenu = page.getByRole("button", { name: "Buka navigasi" });
    if (await mobileMenu.isVisible()) {
      await mobileMenu.click();
    }

    const reportsControl = visibleNavControl(page, "Ringkasan Laporan");
    await expect(reportsControl).toBeVisible();
    await reportsControl.click();
    await expect.poll(() => pathname(page), { timeout: 10_000 }).toBe("/reports");

    await page.goBack({ waitUntil: "domcontentloaded" });
    await expect.poll(() => pathname(page), { timeout: 10_000 }).toBe("/map");
    await page.goForward({ waitUntil: "domcontentloaded" });
    await expect.poll(() => pathname(page), { timeout: 10_000 }).toBe("/reports");
  });

  test("keyboard navigation reaches visible controls and exposes a visible focus indicator", async ({
    page
  }) => {
    await waitForRouteShell(page, "/map");

    await page.keyboard.press("Tab");
    let visitedFocusable = 0;
    for (let index = 0; index < 18; index += 1) {
      const focusState = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        if (!element || element === document.body) return null;
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          visible: rect.width > 0 && rect.height > 0,
          outline: style.outlineStyle !== "none" && style.outlineWidth !== "0px",
          tag: element.tagName
        };
      });

      if (focusState) {
        visitedFocusable += 1;
        expect(focusState.visible, `Focused ${focusState.tag} must be visible`).toBe(true);
        expect(focusState.outline, `Focused ${focusState.tag} must expose a focus indicator`).toBe(
          true
        );
      }
      await page.keyboard.press("Tab");
    }
    expect(visitedFocusable).toBeGreaterThan(3);
  });

  test("reduced-motion preference suppresses dashboard animation and transitions", async ({
    page
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await waitForRouteShell(page, "/map");

    await expect
      .poll(() =>
        page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      )
      .toBe(true);
    // In one go: an element that is replaced in between has no style any more.
    const motionDurations = await page.evaluate(() =>
      [...document.querySelectorAll("body *")].map((element) => {
        const style = getComputedStyle(element);
        const toMilliseconds = (value: string) => {
          const first = value.split(",")[0]?.trim() ?? "0s";
          return first.endsWith("ms") ? Number.parseFloat(first) : Number.parseFloat(first) * 1000;
        };
        return {
          animation: toMilliseconds(style.animationDuration),
          transition: toMilliseconds(style.transitionDuration)
        };
      })
    );

    expect(
      Math.max(...motionDurations.map((duration) => duration.animation), 0)
    ).toBeLessThanOrEqual(50);
    expect(
      Math.max(...motionDurations.map((duration) => duration.transition), 0)
    ).toBeLessThanOrEqual(50);
  });

  test("primary routes do not introduce horizontal overflow at the supported viewport", async ({
    page
  }) => {
    await waitForRouteShell(page, "/reports");
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth
    }));
    expect(dimensions.documentWidth, JSON.stringify(dimensions)).toBeLessThanOrEqual(
      dimensions.viewport + 1
    );
    expect(dimensions.bodyWidth, JSON.stringify(dimensions)).toBeLessThanOrEqual(
      dimensions.viewport + 1
    );
  });

  test("@drawer mobile navigation drawer opens, closes with Escape, and restores trigger focus", async ({
    page
  }) => {
    await waitForRouteShell(page, "/map");

    const menu = page.getByRole("button", { name: "Buka navigasi" });
    await expect(menu).toBeVisible();
    await menu.focus();
    await menu.click();

    const drawer = page.getByTestId("mobile-sidebar-drawer");
    await expect(drawer).toBeVisible();
    const drawerControl = drawer.locator("a:visible, button:visible").first();
    await expect(drawerControl).toBeVisible();
    await expect(drawerControl).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(drawer).toHaveClass(/-translate-x-full/);
    await expect(menu).toBeFocused();
  });

  test("admin audit route opens for an admin", async ({ page }) => {
    await signInAs(page, "admin");
    await waitForRouteShell(page, "/admin/audit");

    await expect(page.locator("#audit-log-title")).toBeVisible();
  });
});

test.describe("R5 serious/critical accessibility gate", () => {
  for (const route of primaryRoutes) {
    test(`${route.path} has no serious or critical axe violations`, async ({ page }) => {
      await waitForRouteShell(page, route.path);

      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      const severeViolations = results.violations.filter(
        (violation) => violation.impact === "serious" || violation.impact === "critical"
      );
      expect(severeViolations, JSON.stringify(severeViolations, null, 2)).toEqual([]);
    });
  }
});

test.describe("UX rollout: mobile layout (390x844)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the total comes first and the map after it, palette trigger is visible, icon buttons are 44px", async ({ page }) => {
    await page.goto("/map", { waitUntil: "domcontentloaded" });
    const mapCard = page.getByTestId("leaflet-map").or(page.locator(".leaflet-container")).first();
    await expect(mapCard).toBeVisible();
    const kpi = page.getByTestId("kpi-grid");
    await expect(kpi).toBeVisible();
    const mapBox = await mapCard.boundingBox();
    const kpiBox = await kpi.boundingBox();
    expect(mapBox && kpiBox && kpiBox.y + kpiBox.height <= mapBox.y).toBeTruthy();

    await expect(page.getByRole("button", { name: "Cari wilayah atau halaman" })).toBeVisible();

    const iconButtons = page
      .locator("header button:visible, main button:visible")
      .filter({ hasNot: page.locator("text=/\\S/") });
    const count = await iconButtons.count();
    for (let i = 0; i < count; i += 1) {
      const box = await iconButtons.nth(i).boundingBox();
      expect(box && box.width >= 44 && box.height >= 44, `icon button #${i} is at least 44x44`).toBeTruthy();
    }
  });

  test("/uploads review shows cards and no table", async ({ page }) => {
    await page.goto("/uploads", { waitUntil: "domcontentloaded" });
    await expect(page.locator("main").first()).toBeVisible();
    await expect(page.locator("main table")).toHaveCount(0);
  });
});

test.describe("UX rollout: dark mode follows the class, not the OS", () => {
  test("theme=dark under an OS light scheme changes shell, chart grid and tiles", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/analytics", { waitUntil: "domcontentloaded" });
    const shell = page.getByTestId("app-shell");
    await expect(shell).toBeVisible();
    const lightBg = await shell.evaluate((el) => getComputedStyle(el).backgroundColor);
    const grid = page.locator(".recharts-cartesian-grid line").first();
    const lightStroke = (await grid.count()) ? await grid.evaluate((el) => getComputedStyle(el).stroke) : null;

    await page.evaluate(() => window.localStorage.setItem("petakeu-theme", "dark"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveClass(/dark/);
    const darkBg = await page.getByTestId("app-shell").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(darkBg).not.toBe(lightBg);
    const darkGrid = page.locator(".recharts-cartesian-grid line").first();
    if (lightStroke !== null && (await darkGrid.count())) {
      expect(await darkGrid.evaluate((el) => getComputedStyle(el).stroke)).not.toBe(lightStroke);
    }

    await page.goto("/map", { waitUntil: "domcontentloaded" });
    const tile = page.locator(".leaflet-tile").first();
    await expect(tile).toBeVisible({ timeout: 15_000 });
    expect(await tile.getAttribute("src")).toMatch(/basemaps\.cartocdn\.com|dark/);
  });
});
