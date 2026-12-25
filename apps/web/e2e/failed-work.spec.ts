import { test, expect, signInAs } from "./fixtures";

test("an administrator tries failed work again, or dismisses it", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/admin/failed-work");
  const rows = page.getByTestId("failed-work-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("setoran-jateng-juli.xlsx");
  await expect(rows.first()).toContainText("ECONNREFUSED");

  // A mail that may have arrived is sent again only after a question.
  const mail = rows.filter({ hasText: "Rekap bulanan" });
  await expect(mail).toContainText("Mungkin sudah sampai");
  await mail.getByRole("button", { name: /Kirim ulang/ }).click();
  await expect(page.getByRole("alertdialog")).toContainText("kepala@contoh.go.id mungkin sudah menerimanya");
  await page.getByRole("alertdialog").getByRole("button", { name: "Batal" }).click();
  await expect(rows).toHaveCount(2);

  await page.getByRole("button", { name: "Coba semua lagi" }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.getByText("1 pekerjaan dicoba lagi")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pekerjaan gagal", level: 1 })).toBeFocused();
  await mail.getByRole("button", { name: /Abaikan/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Abaikan" }).click();
  await expect(page.getByText("Tidak ada pekerjaan yang gagal.")).toBeVisible();
});

test("operators do not get that page", async ({ page }) => {
  await signInAs(page, "operator");
  await page.goto("/admin/failed-work");
  await expect(page.getByRole("heading", { name: "Pekerjaan gagal" })).toHaveCount(0);
});
