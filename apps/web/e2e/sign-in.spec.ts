import { clearMockFailure, expect, failMock, signInAs, test, type Page } from "./fixtures";

const PASSWORD = "kata sandi contoh";

async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
}

/** Starts as a visitor once; later loads keep whoever signed in. */
async function startAsVisitor(page: Page) {
  await page.addInitScript(() => {
    if (window.localStorage.getItem("petakeu.mock-session") === null) {
      window.localStorage.setItem("petakeu.mock-session", JSON.stringify({ sub: "anonymous", role: "public" }));
    }
  });
}

test.describe("Masuk dan keluar", () => {
  test("a protected page asks a visitor to sign in and then opens where they were going", async ({ page }) => {
    await startAsVisitor(page);
    await page.goto("/uploads?period=2025-08&tab=riwayat");
    await expect(page).toHaveURL(/\/login\?next=/);

    await logIn(page, "operator@contoh.go.id", "salah sekali ini");
    await expect(page.getByRole("alert")).toHaveText("Email atau kata sandi salah");
    await logIn(page, "operator@contoh.go.id");
    await expect(page).toHaveURL(/\/uploads\?period=2025-08&tab=riwayat/);
    await expect(page.getByRole("button", { name: "Menu akun Budi Santoso" })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("button", { name: "Menu akun Budi Santoso" })).toBeVisible();
  });

  test("visitors see the public map without rupiah, and only public pages in the menu", async ({ page }) => {
    await startAsVisitor(page);
    await page.goto("/map");
    await expect(page.getByRole("link", { name: "Masuk" })).toBeVisible();
    const menu = page.getByTestId("desktop-sidebar-wrapper");
    await expect(menu.getByRole("button", { name: "Peta Panas" })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Analitik Eksekutif" })).toHaveCount(0);
    await expect(page.getByRole("main")).not.toContainText("Rp ");
  });

  test("signing out returns to the public map in every tab", async ({ page, context }) => {
    await startAsVisitor(page);
    await page.goto("/login");
    await logIn(page, "pengamat@contoh.go.id");
    await expect(page).toHaveURL(/\/map/);
    const other = await context.newPage();
    await other.goto("/analytics");
    await expect(other.getByRole("button", { name: "Menu akun Siti Rahma" })).toBeVisible();

    await page.getByRole("button", { name: "Menu akun Siti Rahma" }).click();
    await page.getByRole("menuitem", { name: "Keluar" }).click();
    await expect(page.getByRole("link", { name: "Masuk" })).toBeVisible();
    await expect(page).toHaveURL(/\/map/);
    await expect(other).toHaveURL(/\/login\?next=%2Fanalytics/);
  });

  test("a role that is too low gets an explanation, not a sign-in form", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/admin/audit");
    await expect(page.getByRole("heading", { name: "Anda tidak memiliki akses ke halaman ini" })).toBeVisible();
  });

  test("an unreachable server is reported as such on protected pages", async ({ page }) => {
    await signInAs(page, "admin");
    await failMock(page, "session");
    await page.goto("/analytics");
    await expect(page.getByRole("heading", { name: "Tidak dapat terhubung ke server" })).toBeVisible();
    await clearMockFailure(page);
    await page.getByRole("button", { name: "Coba lagi" }).click();
    await expect(page.getByRole("heading", { name: "Kinerja penerimaan daerah" })).toBeVisible();
  });
});

test.describe("Tautan email", () => {
  test("a forgotten password is replaced through the mailed link", async ({ page }) => {
    await startAsVisitor(page);
    await page.goto("/login");
    await page.getByRole("link", { name: "Lupa kata sandi?" }).click();
    await page.getByLabel("Email").fill("siapa@contoh.go.id");
    await page.getByRole("button", { name: "Kirim tautan" }).click();
    await expect(page.getByText("Jika siapa@contoh.go.id terdaftar")).toBeVisible();

    await page.goto("/reset-password#token=reset-ok");
    await page.getByLabel("Kata sandi baru").fill("kuda batu tangga");
    await page.getByRole("button", { name: "Simpan kata sandi" }).click();
    await expect(page.getByText("Kata sandi baru tersimpan. Silakan masuk.")).toBeVisible();

    await page.goto("/reset-password#token=lama");
    await page.getByLabel("Kata sandi baru").fill("kuda batu tangga");
    await page.getByRole("button", { name: "Simpan kata sandi" }).click();
    await expect(page.getByRole("heading", { name: "Tautan tidak berlaku" })).toBeVisible();
  });

  test("an invitation becomes an account", async ({ page }) => {
    await startAsVisitor(page);
    await page.goto("/accept-invite#token=lama");
    await expect(page.getByRole("heading", { name: "Undangan tidak berlaku" })).toBeVisible();

    await page.goto("/accept-invite#token=invite-ok");
    await expect(page.getByLabel("Email")).toHaveValue("undangan@contoh.go.id");
    await page.getByLabel("Kata sandi", { exact: true }).fill("kuda batu tangga");
    await page.getByRole("button", { name: "Buat akun dan masuk" }).click();
    await expect(page.getByRole("button", { name: "Menu akun Rina Wulandari" })).toBeVisible();
    await expect(page).toHaveURL(/\/map/);
  });
});

test("the profile page renames, changes the password and ends sessions", async ({ page }) => {
  await signInAs(page, "viewer");
  await page.goto("/profile");
  await page.getByLabel("Nama").fill("Nama Baru");
  await page.getByRole("button", { name: "Simpan nama" }).click();
  await expect(page.getByRole("button", { name: "Menu akun Nama Baru" })).toBeVisible();

  await page.getByLabel("Kata sandi saat ini").fill("bukan ini");
  await page.getByLabel("Kata sandi baru").fill("trombon senja lumut");
  await page.getByRole("button", { name: "Ubah kata sandi" }).click();
  await expect(page.getByRole("alert")).toHaveText("Kata sandi saat ini salah");

  await expect(page.getByTestId("session-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Keluarkan Chrome di Android" }).click();
  await expect(page.getByTestId("session-row")).toHaveCount(1);

  await page.getByRole("button", { name: "Keluar dari semua perangkat" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Keluar dari semua" }).click();
  await expect(page).toHaveURL(/\/login/);
});
