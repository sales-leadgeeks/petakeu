import { clearMockFailure, expect, failMock, signInAs, test } from "./fixtures";

/** `/map` states against the MSW scenario data (`?scenario=`). */
test.describe("Dasbor peta", () => {
  test("shows the map, legend and the top region's detail", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map");

    await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Legenda" })).toBeVisible();
    // With nothing selected the panel describes the region with the highest value.
    await expect(page.getByText("Wilayah dipilih")).toBeVisible();
    await expect(page.getByRole("region", { name: /Jakarta/ })).toBeVisible();
  });

  test("switching the period updates the URL and the figures", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?period=2025-08");
    const infoCard = page.getByText("Wilayah dipilih").locator("xpath=ancestor::*[contains(., 'Rp')][1]");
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

  test("opens a province from the map and keeps place, view and comparison in the URL", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?period=2025-08");
    await page.getByRole("radio", { name: "Provinsi" }).click();
    await expect(page).toHaveURL(/level=1/);
    await expect(page.getByRole("region", { name: "DKI Jakarta" })).toContainText("kabupaten/kota melapor");
    await page.getByRole("radio", { name: "Tabel" }).click();
    await page.getByTestId("region-table").getByText("Jawa Timur").click();
    await expect(page).toHaveURL(/parent=prov-35/);
    await expect(page.getByTestId("kpi-regions")).toContainText("1/1");
    await page.getByLabel("Bandingkan dengan").selectOption("mom");
    await expect(page.getByTestId("region-table").getByRole("columnheader", { name: /MoM/ })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("navigation", { name: "Wilayah pada peta" })).toContainText("Jawa Timur");
    await expect(page.getByTestId("region-row")).toHaveCount(1);
    await page.getByRole("button", { name: "Indonesia" }).click();
    await expect(page.getByTestId("region-row").first()).toContainText("Bali");
  });

  test("leaves the wheel to the page, and zooms with Ctrl", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?period=2025-08");
    await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
    const map = page.getByTestId("map-canvas");
    await map.scrollIntoViewIfNeeded();
    const box = (await map.boundingBox())!;
    const [top, zoom] = [() => page.locator("#main-content").evaluate((main) => main.scrollTop), () => page.locator(".leaflet-proxy").evaluate((element) => element.style.transform)];
    await page.mouse.move(box.x + box.width / 2, Math.min(box.y + box.height / 2, 600));
    const [before, scale] = [await top(), await zoom()];
    await page.mouse.wheel(0, 200);
    await expect.poll(top).toBeGreaterThan(before);
    await expect(page.getByText("Tahan Ctrl sambil menggulir")).toBeVisible();
    expect(await zoom()).toBe(scale);
    const after = await top();
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect.poll(zoom).not.toBe(scale);
    expect(await top()).toBe(after);
  });

  test("names each change after what it is compared with, also after switching back and forth", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?period=2025-08&view=tabel");
    const changes: Record<string, string> = {};
    for (const mode of ["mom", "yoy"]) {
      await page.getByLabel("Bandingkan dengan").selectOption(mode);
      await expect(page.getByTestId("region-table").getByRole("columnheader", { name: new RegExp(mode, "i") })).toBeVisible();
      changes[mode] = (await page.getByTestId("region-row").filter({ hasText: "Kota Surabaya" }).getByText(/%$/).last().innerText()).trim();
    }
    expect(changes.mom).not.toBe(changes.yoy);

    await page.getByRole("radio", { name: "Peta", exact: true }).click();
    for (const mode of ["yoy", "mom", "yoy", "mom"]) {
      await page.getByLabel("Bandingkan dengan").selectOption(mode);
      await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
      await expect(async () => {
        for (const shape of await page.locator("path.leaflet-interactive").all()) await shape.dispatchEvent("mouseover");
        const tooltip = page.locator(".leaflet-tooltip").filter({ hasText: "Kota Surabaya" }).last();
        await expect(tooltip).toContainText(`(${mode === "yoy" ? "YoY" : "MoM"} ${changes[mode]})`, { timeout: 500 });
      }).toPass({ timeout: 10_000 });
    }
  });

  test("sends the boundaries once, not with every month", async ({ page }) => {
    await signInAs(page, "viewer");
    const seen: string[] = [];
    const figures: Array<Promise<{ features: Array<{ geometry: unknown }> }>> = [];
    page.on("response", (response) => {
      if (!/\/geo\/(boundaries|choropleth)/.test(response.url())) return;
      seen.push(response.url());
      if (response.url().includes("choropleth")) figures.push(response.json());
    });
    await page.goto("/map?period=2025-08");
    await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
    await page.getByRole("combobox", { name: "Pilih periode" }).click();
    await page.getByRole("option", { name: "Jul 2025" }).click();
    await expect.poll(() => seen.filter((url) => url.includes("period=2025-07")).length).toBeGreaterThan(0);
    await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
    expect(seen.filter((url) => url.includes("/geo/boundaries"))).toHaveLength(1);
    const answers = await Promise.all(figures);
    expect(answers.length).toBeGreaterThan(1);
    for (const { features } of answers) {
      expect(features.length).toBeGreaterThan(0);
      expect(features.filter(({ geometry }) => geometry !== null)).toEqual([]);
    }
  });

  test("keeps everything else when the map itself does not arrive", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.context().route(/MapCanvas/, (route) => route.abort());
    await page.goto("/map");
    const alert = page.getByRole("alert").filter({ hasText: "Peta belum dapat dimuat" });
    await expect(alert).toBeVisible();
    await expect(page.getByRole("heading", { name: "Dasbor Intelijen Fiskal Daerah" })).toBeVisible();
    await alert.getByRole("button", { name: "Lihat tabel" }).click();
    await expect(page.getByRole("table").first()).toBeVisible();
    await expect(alert).toHaveCount(0);
  });

  test("keeps all regions in the middle when the card changes its height, until somebody moves the map", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/map");
    await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
    /** How far the middle of all shapes is below the middle of the map. */
    const offCentre = () =>
      page.evaluate(() => {
        const map = document.querySelector(".leaflet-container")!.getBoundingClientRect();
        const shapes = [...document.querySelectorAll(".leaflet-overlay-pane .leaflet-interactive")].map((shape) => shape.getBoundingClientRect());
        const [top, bottom] = [Math.min(...shapes.map((box) => box.top)), Math.max(...shapes.map((box) => box.bottom))];
        return Math.abs((top + bottom) / 2 - (map.top + map.bottom) / 2);
      });
    await expect.poll(offCentre).toBeLessThan(6);
    await page.setViewportSize({ width: 1280, height: 640 });
    await expect.poll(offCentre).toBeLessThan(6);

    await page.getByRole("button", { name: "Perbesar peta" }).click();
    await page.locator(".leaflet-container").focus();
    for (let press = 0; press < 3; press += 1) await page.keyboard.press("ArrowDown");
    await expect.poll(offCentre).toBeGreaterThan(60);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(400);
    expect(await offCentre()).toBeGreaterThan(60);
  });
});
