import { expect, openVisitor, test } from "./support";

test("someone from the agency signs in through its identity provider", async ({ browser }) => {
  const page = await openVisitor(browser);
  const button = page.getByRole("button", { name: "Masuk dengan SSO Pemprov" });

  await page.goto("/analytics?from=2026-01&to=2026-10");
  await button.click();
  await expect(page.getByRole("heading", { name: "SSO uji" })).toBeVisible();
  await page.getByRole("button", { name: "Batal" }).click();
  await expect(page.getByRole("alert")).toContainText("Anda membatalkan masuk");
  await page.getByRole("link", { name: "Kembali ke halaman masuk" }).click();

  await page.goto("/analytics?from=2026-01&to=2026-10");
  await button.click();
  await page.getByLabel("Akun").fill("tri");
  await page.getByRole("button", { name: "Lanjut" }).click();
  await expect(page.getByRole("button", { name: /^Menu akun .*Tri Handayani/ })).toBeVisible();
  await expect(page).toHaveURL(/\/analytics\?from=2026-01&to=2026-10/);

  // The session is Petakeu's own: it survives a reload without the provider.
  await page.reload();
  await expect(page.getByRole("button", { name: /^Menu akun .*Tri Handayani/ })).toBeVisible();
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Anda tidak memiliki akses ke halaman ini" })).toBeVisible();
});
