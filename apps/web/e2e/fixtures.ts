import { test as base, expect, type Page } from "@playwright/test";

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

type Role = "public" | "viewer" | "operator" | "admin";

/** Starts the page as someone who has signed in before. The mocks take any identity. */
export async function signInAs(page: Page, who: Role | { sub: string; role: Role }) {
  const claims = typeof who === "string" ? { sub: `${who}-e2e`, role: who } : who;
  await page.addInitScript(
    (session) => window.localStorage.setItem("petakeu.mock-session", session),
    JSON.stringify({ email: `${claims.role}@contoh.go.id`, name: "Akun Contoh", ...claims })
  );
}

/** Authorization header for calling a mocked endpoint directly from a page. */
export function mockAuthorization(claims: { sub: string; role: Role }): string {
  return `Bearer mock.${Buffer.from(encodeURIComponent(JSON.stringify(claims))).toString("base64")}.unsigned`;
}

/** Makes a mocked endpoint group answer 500 until `clearMockFailure` is called. */
export async function failMock(page: Page, name: "choropleth" | "session") {
  await page.addInitScript((value) => window.sessionStorage.setItem("petakeu.mock-fail", value), name);
}

export async function clearMockFailure(page: Page) {
  await page.evaluate(() => window.sessionStorage.removeItem("petakeu.mock-fail"));
}

export { expect };
export type { Locator, Page } from "@playwright/test";
