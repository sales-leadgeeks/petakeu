import { expect, signInAs, test, type Page } from "./fixtures";

/**
 * axe does not judge text on gradients. So here the page is drawn once without
 * its letters, and each text is compared with the pixels that lie behind it.
 */
async function textsBelow(page: Page, limit: number) {
  const texts = await page.evaluate(() => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [red, green, blue, alpha] = canvas.getImageData(0, 0, 1, 1).data;
      return [red, green, blue, alpha / 255];
    };
    const found: Array<{ text: string; color: number[]; x: number; y: number; width: number; height: number }> = [];
    const walker = document.createTreeWalker(document.querySelector("[data-testid=app-shell]")!, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const element = walker.currentNode.parentElement!;
      const text = walker.currentNode.textContent!.trim();
      // The word in gradient letters has no colour of its own; its two ends are in living-surface-app.css.
      if (!text || element.closest("svg, option, [inert], .sr-only, .ls-ink, .leaflet-container, [disabled], [aria-disabled=true]")) continue;
      const color = rgba(getComputedStyle(element).color);
      for (let parent: Element | null = element; parent; parent = parent.parentElement) color[3] *= Number(getComputedStyle(parent).opacity);
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const { x, y, width, height } of range.getClientRects()) if (width > 2 && height > 2) found.push({ text: text.slice(0, 40), color, x, y, width, height });
    }
    return found;
  });
  await page.addStyleTag({ content: "*, *::placeholder { color: transparent !important; text-decoration-color: transparent !important } .ls-ink { background: none !important }" });
  const picture = (await page.screenshot()).toString("base64");
  const low = await page.evaluate(async ({ picture, texts, limit }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${picture}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.width, image.height];
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(image, 0, 0);
    const light = (color: number[]) => color.slice(0, 3).map((value) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    return texts.flatMap(({ text, color, x, y, width, height }) => {
      // The middle of the line, where letters are, not the edge of the next surface.
      const [left, top] = [Math.max(0, Math.floor(x)), Math.floor(y + height * 0.2)];
      const box = [Math.min(canvas.width - left, Math.ceil(width)), Math.max(1, Math.ceil(height * 0.6))];
      if (box[0] <= 0 || top < 0 || top + box[1] > canvas.height) return [];
      const { data } = context.getImageData(left, top, box[0], box[1]);
      const ratios: number[] = [];
      for (let at = 0; at < data.length; at += 4 * Math.max(1, Math.floor(data.length / 1600))) {
        const behind = [data[at], data[at + 1], data[at + 2]];
        const [one, other] = [light(behind.map((value, index) => value * (1 - color[3]) + color[index] * color[3])), light(behind)].sort((a, b) => b - a);
        ratios.push((one + 0.05) / (other + 0.05));
      }
      const worst = ratios.sort((a, b) => a - b)[Math.floor(ratios.length * 0.03)];
      return worst < limit ? [`${worst.toFixed(2)} "${text}" at ${left},${top}`] : [];
    });
  }, { picture, texts, limit });
  return { checked: texts.length, low };
}

test.describe("surfaces of the map page", () => {
  for (const theme of ["light", "dark"]) {
    for (const width of [1440, 390]) {
      test(`every text can be read on what lies behind it, ${theme}, ${width} px`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await signInAs(page, "admin");
        await page.addInitScript((value) => window.localStorage.setItem("petakeu-theme", value), theme);
        await page.setViewportSize({ width, height: 5400 });
        await page.goto("/map?period=2025-08");
        await expect(page.locator(".leaflet-interactive").first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        const { checked, low } = await textsBelow(page, 4.5);
        expect(checked).toBeGreaterThan(120);
        expect(low).toEqual([]);
      });
    }
  }

  test("the total counts up to the exact figure, and the next month goes on from there", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map?period=2025-08");
    const total = page.getByTestId("kpi-gross");
    await expect(total).toHaveText("Rp 313 jt");
    await expect(page.getByTestId("kpi-hero").locator("..")).toHaveClass(/is-settled/);
    await page.getByRole("combobox", { name: "Pilih periode" }).click();
    await page.getByRole("option", { name: "Jul 2025" }).click();
    await expect(total).toHaveText("Rp 305 jt");
  });

  test("whoever wants calm gets every surface, and nothing that moves", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signInAs(page, "viewer");
    await page.goto("/map?scenario=empty");
    // A complete still picture of the empty map: the last frame.
    const drawing = page.getByTestId("empty-map-animation").locator("svg");
    await expect(drawing).toBeVisible();
    const still = await drawing.innerHTML();
    await page.waitForTimeout(400);
    expect(await drawing.innerHTML()).toBe(still);
    expect(await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running").length)).toBe(0);
    await expect(page.getByTestId("kpi-hero")).toHaveCSS("background-image", /linear-gradient/);
  });
});
