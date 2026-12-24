import path from "node:path";

import { test as base, expect, type Page } from "@playwright/test";

/** Where specs drop illustrative screenshots; never the tracked `e2e-screenshots/`. */
export const SCREENSHOT_DIR = path.resolve(
  process.cwd(),
  process.env.PETAKEU_SCREENSHOT_DIR ?? "test-results/screenshots"
);

const TILE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

/** Browser tests must not depend on third-party tile or font servers. */
export const test = base.extend<{ offlineAssets: void }>({
  offlineAssets: [
    async ({ context }, use) => {
      await context.route(/tile\.openstreetmap\.org|basemaps\.cartocdn\.com/, (route) =>
        route.fulfill({ contentType: "image/png", body: TILE_PNG })
      );
      await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) =>
        route.fulfill({ contentType: "text/css", body: "" })
      );
      await use();
    },
    { auto: true }
  ]
});

function unsignedJwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.`;
}

/**
 * Mocked runs only decode the token, so an unsigned one is enough. Against a
 * live site (`PETAKEU_RUN_LIVE_E2E=1`) the real `PETAKEU_<ROLE>_TOKEN` is required.
 */
function tokenFor(role: string): string {
  if (process.env.PETAKEU_RUN_LIVE_E2E !== "1") return unsignedJwt({ sub: `${role}-e2e`, role });
  const name = `PETAKEU_${role.toUpperCase()}_TOKEN`;
  const token = process.env[name];
  if (!token) throw new Error(`${name} is required for live runs`);
  return token;
}

export async function signInAs(page: Page, role: "public" | "viewer" | "operator" | "admin") {
  await page.addInitScript((token) => {
    window.localStorage.setItem("petakeu.access_token", token);
  }, tokenFor(role));
}

/** Makes a mocked endpoint group answer 500 until `clearMockFailure` is called. */
export async function failMock(page: Page, name: "choropleth") {
  await page.addInitScript((value) => window.sessionStorage.setItem("petakeu.mock-fail", value), name);
}

export async function clearMockFailure(page: Page) {
  await page.evaluate(() => window.sessionStorage.removeItem("petakeu.mock-fail"));
}

export { expect };
export type { Locator, Page } from "@playwright/test";
