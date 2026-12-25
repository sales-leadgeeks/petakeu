import { test, expect, signInAs } from "./fixtures";

/** Fiscal alerts and messages (mocked). The mocks start with one red and one orange alert. */
test.describe("Peringatan fiskal", () => {
  test("the map tells about unread red alerts until they are read, also after a reload", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/map");
    const banner = page.getByTestId("alert-banner");
    await expect(banner).toContainText("1 daerah baru berstatus Merah sejak");
    await expect(banner.getByRole("link", { name: "Kota Bandung" })).toHaveAttribute("href", /\/map\?.*region=Kota\+Bandung/);
    await expect(page.getByRole("button", { name: "Pemberitahuan, 2 belum dibaca" })).toBeVisible();

    await banner.getByRole("button", { name: "Tandai dibaca" }).click();
    await expect(banner).toBeHidden();
    await expect(page.getByRole("button", { name: "Pemberitahuan, 1 belum dibaca" })).toBeVisible();
    const answered = page.waitForResponse(/\/api\/alerts\?/);
    await page.reload();
    await answered;
    await expect(page.getByRole("heading", { name: "Dasbor Intelijen Fiskal Daerah" })).toBeVisible();
    await expect(banner).toHaveCount(0);
  });

  test("visitors get neither alerts nor a bell, and nothing is asked for them", async ({ page }) => {
    await signInAs(page, "public");
    let requests = 0;
    page.on("request", (request) => {
      if (/\/api\/(alerts|notifications)/.test(request.url())) requests += 1;
    });
    await page.goto("/map");
    await expect(page.getByRole("heading", { name: "Dasbor Intelijen Fiskal Daerah" })).toBeVisible();
    await expect(page.getByTestId("alert-banner")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Pemberitahuan/ })).toHaveCount(0);
    expect(requests).toBe(0);
  });

  test("an operator assigns an alert, follows it up with a note, and opens it again", async ({ page }) => {
    await signInAs(page, "operator");
    await page.goto("/alerts");
    const bandung = page.getByTestId("alert-row").filter({ hasText: "Kota Bandung" });
    await expect(bandung).toContainText("Setoran turun >50% dibanding rata-rata");
    await expect(page.getByTestId("alert-row")).toHaveCount(2);

    await bandung.getByRole("button", { name: "Pilih penanggung jawab Kota Bandung" }).click();
    await page.getByRole("dialog").getByLabel("Penanggung jawab").selectOption({ label: "Budi Santoso" });
    await page.getByRole("dialog").getByRole("button", { name: "Simpan" }).click();
    await expect(bandung).toContainText("Penanggung jawab: Budi Santoso");

    await bandung.getByRole("button", { name: "Tindak lanjuti Kota Bandung" }).click();
    await page.getByRole("dialog").getByLabel(/Catatan/).fill("Bapenda sudah dihubungi");
    await page.getByRole("dialog").getByRole("button", { name: "Simpan" }).click();
    await expect(page.getByTestId("alert-row")).toHaveCount(1);
    // The button that opened the panel is gone; the focus is not.
    await expect(page.getByRole("heading", { name: "Peringatan fiskal", level: 1 })).toBeFocused();
    await page.getByRole("button", { name: "Ditindaklanjuti (1)" }).click();
    await expect(page).toHaveURL(/status=acknowledged/);
    await expect(bandung).toContainText("Ditindaklanjuti oleh Akun Contoh");
    await expect(bandung).toContainText("Bapenda sudah dihubungi");

    await bandung.getByRole("button", { name: "Buka lagi Kota Bandung" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Buka lagi" }).click();
    await expect(page.getByText("Tidak ada peringatan di sini.")).toBeVisible();
    await page.getByRole("button", { name: "Terbuka (2)" }).click();
    await expect(page.getByTestId("alert-row")).toHaveCount(2);
  });

  test("a viewer reads alerts but cannot change them", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/alerts?kategori=orange");
    const row = page.getByTestId("alert-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Kota Surabaya");
    await expect(page.getByRole("button", { name: /Tindak lanjuti|penanggung jawab/ })).toHaveCount(0);
    await row.getByRole("button", { name: "Tandai Kota Surabaya dibaca" }).click();
    await expect(row.getByText("Baru")).toHaveCount(0);
  });
});

test("a page that no longer exists leads back to the last one", async ({ page }) => {
  await signInAs(page, "operator");
  await page.goto("/alerts?hal=4");
  await expect(page.getByTestId("alert-row")).toHaveCount(2);
  await expect(page).not.toHaveURL(/hal=/);
});

test.describe("Pemberitahuan", () => {
  test("the bell lists messages and leads to what they are about", async ({ page }) => {
    await signInAs(page, { sub: "admin-demo", role: "admin" });
    await page.goto("/about");
    await page.getByRole("button", { name: "Pemberitahuan, 3 belum dibaca" }).click();
    const panel = page.getByRole("dialog", { name: "Pemberitahuan" });
    await expect(panel).toContainText("2 peringatan fiskal belum dibaca");
    await panel.getByRole("link", { name: /setoran-juli\.xlsx menunggu tinjauan/ }).click();
    await expect(page).toHaveURL(/\/admin\/approvals/);
    await expect(page.getByRole("button", { name: "Pemberitahuan, 2 belum dibaca" })).toBeVisible();
  });

  test("everyone chooses what they want to hear, and how", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/profile");
    const card = page.getByRole("region", { name: "Pemberitahuan" });
    // Only what concerns a viewer.
    await expect(card.getByRole("group")).toHaveCount(2);
    const digest = card.getByRole("group", { name: "Ringkasan peringatan harian" });
    await expect(digest.getByRole("checkbox")).toHaveCount(1);
    // A reload would cut off a choice that is still on its way.
    const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/notifications/preferences/"));
    await digest.getByLabel("Surel").check();
    await saved;
    await page.reload();
    await expect(digest.getByLabel("Surel")).toBeChecked();
  });
});
