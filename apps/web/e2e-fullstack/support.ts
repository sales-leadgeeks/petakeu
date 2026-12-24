import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";

import { expect, test as base, type Browser, type Page } from "@playwright/test";

import type ExcelJSNamespace from "exceljs";

// The web package has no spreadsheet dependency; borrow the server's.
const serverRequire = createRequire(path.resolve(process.cwd(), "../server/package.json"));
export const ExcelJS = serverRequire("exceljs") as typeof ExcelJSNamespace;

export type Role = "public" | "viewer" | "operator" | "admin";

function signToken(role: Role): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is required; run this through `pnpm test:fullstack`");
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: `${role}-journey`, role, iat: now, exp: now + 3600 })}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

export const test = base;
export { expect };

/** Opens a page signed in as `role`; map tiles come from nowhere so runs stay offline. */
export async function openAs(browser: Browser, role: Role): Promise<Page> {
  const context = await browser.newContext({ acceptDownloads: true });
  await context.route(/tile\.openstreetmap\.org|basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (route) =>
    route.fulfill({ status: 204, body: "" })
  );
  await context.addInitScript((token) => {
    window.localStorage.setItem("petakeu.access_token", token);
  }, signToken(role));
  return context.newPage();
}

export async function buildWorkbook(rows: unknown[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Setoran").addRows(rows as never[]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
