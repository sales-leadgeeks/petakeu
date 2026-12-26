import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

import { expect, type Browser, type Page } from "@playwright/test";

import type ExcelJSNamespace from "exceljs";

// The web package has no spreadsheet dependency; borrow the server's.
const serverRequire = createRequire(path.resolve(process.cwd(), "../server/package.json"));
export const ExcelJS = serverRequire("exceljs") as typeof ExcelJSNamespace;

export { expect, test } from "@playwright/test";

const PASSWORD = "kuda batu tangga";

/** A separate browser profile. Map tiles and fonts come from nowhere so runs stay offline. */
export async function openVisitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ acceptDownloads: true });
  await context.route(/tile\.openstreetmap\.org|basemaps\.cartocdn\.com|fonts\.(googleapis|gstatic)\.com/, (route) =>
    route.fulfill({ status: 204, body: "" })
  );
  return context.newPage();
}

/** Runs the command an installer runs, and returns the link it prints. */
export function firstAdminLink(email: string, name: string): string {
  // Against the production stack it runs inside a container.
  const [command, ...prefix] = JSON.parse(process.env.PETAKEU_E2E_SERVER_COMMAND ?? JSON.stringify([process.execPath])) as string[];
  const output = execFileSync(command, [...prefix, "dist/cli/create-admin.js", "--email", email, "--name", name], {
    cwd: path.resolve(process.cwd(), "../server"),
    encoding: "utf8"
  });
  const link = /https?:\/\/\S+#token=\S+/.exec(output)?.[0];
  if (!link) throw new Error(`No link in: ${output}`);
  return link;
}

/** Opens an invitation in a fresh browser and turns it into a signed-in account. */
export async function acceptInvitation(browser: Browser, link: string, name: string): Promise<Page> {
  const page = await openVisitor(browser);
  const { pathname, hash } = new URL(link);
  await page.goto(`${pathname}${hash}`);
  await expect(page.getByLabel("Nama lengkap")).toHaveValue(name);
  await page.getByLabel("Kata sandi", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Buat akun dan masuk" }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^Menu akun .*${name}`) })).toBeVisible();
  return page;
}

/** Invites someone on the users page; there is no mail server here, so the admin gets the link. */
export async function invite(admin: Page, person: { name: string; email: string; role: "Pengamat" | "Operator"; regions: string[] }): Promise<string> {
  await admin.goto("/admin/users");
  await admin.getByRole("button", { name: "Undang pengguna" }).click();
  const panel = admin.getByRole("dialog", { name: "Undang pengguna" });
  await panel.getByLabel("Nama lengkap").fill(person.name);
  await panel.getByLabel("Email").fill(person.email);
  await panel.getByRole("radio", { name: new RegExp(`^${person.role}`) }).check();
  if (person.regions.length === 0) await panel.getByRole("radio", { name: "Semua wilayah" }).check();
  for (const region of person.regions) await panel.getByRole("checkbox", { name: region, exact: true }).check();
  await panel.getByRole("button", { name: "Kirim undangan" }).click();
  const link = await admin.getByRole("dialog", { name: "Undangan siap dibagikan" }).getByLabel("Tautan").inputValue();
  await admin.getByRole("button", { name: "Tutup panel" }).click();
  return link;
}

export async function signOutAndIn(page: Page, name: string, email: string): Promise<void> {
  await page.getByRole("button", { name: new RegExp(`^Menu akun .*${name}`) }).click();
  await page.getByRole("menuitem", { name: "Keluar" }).click();
  await page.getByRole("link", { name: "Masuk" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^Menu akun .*${name}`) })).toBeVisible();
}

export async function buildWorkbook(rows: unknown[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Setoran").addRows(rows as never[]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
