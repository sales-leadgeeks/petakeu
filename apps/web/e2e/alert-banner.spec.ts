import { test, expect, type Page } from "./fixtures";

/**
 * In-app IRF alert banner on /map (MSW mode). The mock layer seeds one red
 * alert event dated "today" and only decodes the token, so a locally minted
 * unsigned JWT carries the role (see accessibility-release.spec.ts).
 */
function unsignedJwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.`;
}

async function useToken(page: Page, claims: Record<string, unknown>) {
  await page.addInitScript((token) => {
    window.localStorage.setItem("petakeu.access_token", token);
  }, unsignedJwt(claims));
}

test.describe("Banner peringatan Merah", () => {
  test("viewer sees the seeded red region; Tutup hides it and a reload keeps it hidden", async ({ page }) => {
    await useToken(page, { sub: "viewer-e2e", role: "viewer" });
    await page.goto("/map");

    const banner = page.getByTestId("alert-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("1 daerah baru berstatus Merah sejak");
    const chip = banner.getByRole("link", { name: "Kota Bandung" });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute("href", /\/map\?.*region=Kota\+Bandung/);

    await banner.getByRole("button", { name: "Tutup" }).click();
    await expect(banner).toBeHidden();
    expect(await page.evaluate(() => window.localStorage.getItem("petakeu.alerts.seen_at"))).not.toBeNull();

    const alerts = page.waitForResponse(/\/defisitwatch\/alerts/);
    await page.reload();
    await alerts;
    await expect(page.getByRole("heading", { name: "Dasbor Intelijen Fiskal Daerah" })).toBeVisible();
    await expect(page.getByTestId("alert-banner")).toHaveCount(0);
  });

  test("the public role never sees the banner", async ({ page }) => {
    await useToken(page, { sub: "public-e2e", role: "public" });
    let alertRequests = 0;
    page.on("request", (request) => {
      if (request.url().includes("/defisitwatch/alerts")) alertRequests += 1;
    });
    await page.goto("/map");
    await expect(page.getByRole("heading", { name: "Dasbor Intelijen Fiskal Daerah" })).toBeVisible();
    await expect(page.getByTestId("alert-banner")).toHaveCount(0);
    expect(alertRequests).toBe(0);
  });
});
