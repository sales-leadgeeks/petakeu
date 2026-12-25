import { expect, signInAs, test } from "./fixtures";

const PERIOD = "2025-08";
/** Denpasar did not report, Semarang reported zero, Surabaya is not published, Bandung also has PKB. */
const PARTIAL = `period=${PERIOD}&scenario=partial`;

test.describe("missing, zero, unpublished and per-type figures", () => {
  test("stay apart on the map and in its table", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto(`/map?${PARTIAL}`);
    await expect(page.getByTestId("kpi-regions")).toHaveText("5/6");
    await expect(page.getByTestId("unpublished-count")).toHaveText("1");
    await expect(page.getByTestId("watchlist-unreported")).toContainText("1 wilayah belum lapor");

    await page.getByRole("radio", { name: "Tabel" }).click();
    const row = (name: string) => page.getByTestId("region-row").filter({ hasText: name });
    await expect(row("Kota Denpasar")).toContainText("Belum lapor");
    await expect(row("Kota Denpasar")).not.toContainText("Rp");
    await expect(row("Kota Semarang")).toContainText("Rp 0");
    await expect(row("Kota Surabaya")).toContainText("Belum dipublikasikan");
  });

  test("narrow to one revenue type, and the choice follows to analytics and reports", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto(`/map?${PARTIAL}`);
    await page.getByRole("combobox", { name: "Jenis penerimaan" }).selectOption({ label: "PKB" });
    await expect(page.getByTestId("kpi-gross")).toHaveText("Rp 12 jt");
    await page.getByRole("button", { name: "Lihat Analitik Lengkap" }).click();
    await expect(page.getByRole("combobox", { name: "Jenis penerimaan" })).toHaveValue("pkb");
    // January to August for six kabupaten/kota, of which one reported this type, once.
    await expect(page.getByText("1 dari 48 sudah masuk")).toBeVisible();
    await page.goto(`/reports?${PARTIAL}&jenis=pkb`);
    await expect(page.getByTestId("province-total-row")).toContainText("Rp 12 jt");
  });

  test("a visitor sees unpublished data as not reported", async ({ page }) => {
    await signInAs(page, "public");
    await page.goto(`/map?${PARTIAL}&public=1`);
    await expect(page.getByTestId("kpi-regions")).toHaveText("4/6");
    await page.getByRole("radio", { name: "Tabel" }).click();
    await expect(page.getByTestId("region-row").filter({ hasText: "Kota Surabaya" })).toContainText("Belum ada data publik");
    await expect(page.getByTestId("unpublished-count")).toHaveCount(0);
  });

  test("an admin previews and saves a fiscal rule", async ({ page }) => {
    await signInAs(page, "admin");
    await page.goto("/admin/fiscal-rules");
    await page.getByLabel("Bagian provinsi (%)").fill("12,5");
    await page.getByLabel("Berlaku mulai").fill("2025-09");
    await page.getByLabel("Dasar atau alasan").fill("Perda Nomor 3");
    await page.getByRole("button", { name: "Lihat dampak" }).click();
    await expect(page.getByTestId("rule-preview")).toContainText("Selisih");
    await page.getByRole("button", { name: "Simpan aturan" }).click();
    await expect(page.getByTestId("fiscal-rule-row").first()).toContainText("12,5%");
  });
});
