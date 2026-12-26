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
    await expect(page.getByRole("button", { name: /^Menu akun .*Budi Santoso/ })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("button", { name: /^Menu akun .*Budi Santoso/ })).toBeVisible();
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
    await expect(other.getByRole("button", { name: /^Menu akun .*Siti Rahma/ })).toBeVisible();

    await page.getByRole("button", { name: /^Menu akun .*Siti Rahma/ }).click();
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

test.describe("Autentikasi dua langkah", () => {
  test("asks for a code after the password, and keeps the address people were going to", async ({ page }) => {
    await startAsVisitor(page);
    await page.goto("/analytics");
    await logIn(page, "bendahara@contoh.go.id");
    await expect(page.getByRole("heading", { name: "Masukkan kode" })).toBeVisible();
    await expect(page.getByLabel("Kode verifikasi")).toBeFocused();
    await page.keyboard.type("000000");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toHaveText("Kode salah atau sudah dipakai");
    await page.getByLabel("Kode verifikasi").fill("123456");
    await page.getByRole("button", { name: "Verifikasi" }).click();
    await expect(page).toHaveURL(/\/analytics/);
    await expect(page.getByRole("button", { name: /^Menu akun .*Rudi Hartono/ })).toBeVisible();
  });

  test("connects an app when it is required, and shows the recovery codes before going on", async ({ page }) => {
    await startAsVisitor(page);
    await page.goto("/login");
    await logIn(page, "admin.baru@contoh.go.id");
    await expect(page.getByRole("img", { name: "Kode QR untuk aplikasi autentikator" })).toBeVisible();
    await expect(page.getByTestId("totp-secret")).toContainText("JBSW Y3DP");
    await page.getByLabel("Kode verifikasi").fill("123456");
    await page.getByRole("button", { name: "Verifikasi" }).click();

    await expect(page.getByRole("list", { name: "Kode pemulihan" }).getByRole("listitem")).toHaveCount(10);
    const next = page.getByRole("button", { name: "Lanjut ke Petakeu" });
    await expect(next).toBeDisabled();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Unduh" }).click();
    expect((await download).suggestedFilename()).toBe("petakeu-kode-pemulihan.txt");
    await page.getByLabel("Saya sudah menyimpan kode ini").check();
    await next.click();
    await expect(page.getByRole("button", { name: /^Menu akun .*Maya Putri/ })).toBeVisible();
  });

  test("can be switched on and off on the profile page", async ({ page }) => {
    await signInAs(page, "viewer");
    await page.goto("/profile");
    const card = page.getByRole("region", { name: "Autentikasi dua langkah" });
    await card.getByRole("button", { name: "Aktifkan" }).click();
    await card.getByLabel("Kata sandi Anda").fill("bukan ini");
    await card.getByRole("button", { name: "Lanjut" }).click();
    await expect(card.getByRole("alert")).toHaveText("Kata sandi saat ini salah");
    await card.getByLabel("Kata sandi Anda").fill(PASSWORD);
    await card.getByRole("button", { name: "Lanjut" }).click();
    await card.getByLabel("Kode verifikasi").fill("123456");
    await card.getByRole("button", { name: "Aktifkan" }).click();
    await card.getByLabel("Saya sudah menyimpan kode ini").check();
    await card.getByRole("button", { name: "Selesai" }).click();
    await expect(card).toContainText("Sisa kode pemulihan: 10");
    await expect(card).not.toContainText("belum pernah dikonfirmasi");

    // Leaving before the codes are written down is noticed later.
    await card.getByRole("button", { name: "Buat kode pemulihan baru" }).click();
    await card.getByLabel("Kode verifikasi").fill("123456");
    await card.getByRole("button", { name: "Buat kode baru" }).click();
    await expect(card.getByRole("list", { name: "Kode pemulihan" })).toBeVisible();
    await page.getByRole("button", { name: "Peta Panas" }).first().click();
    await expect(page).toHaveURL(/\/map/);
    await page.getByRole("button", { name: /Menu akun/ }).click();
    await page.getByRole("menuitem", { name: "Profil & keamanan" }).click();
    await expect(card).toContainText("belum pernah dikonfirmasi");

    await card.getByRole("button", { name: "Matikan" }).click();
    await card.getByLabel("Kode verifikasi").fill("000000");
    await card.getByRole("button", { name: "Matikan" }).click();
    await expect(card.getByRole("alert")).toHaveText("Kode salah atau sudah dipakai");
    await card.getByLabel("Kode verifikasi").fill("123456");
    await card.getByRole("button", { name: "Matikan" }).click();
    await expect(card.getByRole("button", { name: "Aktifkan" })).toBeVisible();
  });
});

test.describe("Akun instansi", () => {
  test("goes to the provider and comes back to the page people wanted", async ({ page }) => {
    await startAsVisitor(page);
    await page.goto("/analytics?from=2025-01");
    await page.getByRole("button", { name: "Masuk dengan SSO Pemprov Contoh" }).click();
    await expect(page.getByRole("button", { name: /^Menu akun .*Tri Handayani/ })).toBeVisible();
    await expect(page).toHaveURL(/\/analytics\?from=2025-01/);
  });

  test("explains a refusal and offers the way back", async ({ page }) => {
    await startAsVisitor(page);
    await page.goto("/login/sso?error=access_denied&state=mock");
    await expect(page.getByRole("alert")).toContainText("Anda membatalkan masuk");
    await page.getByRole("link", { name: "Kembali ke halaman masuk" }).click();
    await expect(page.getByRole("heading", { name: "Masuk" })).toBeVisible();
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
    await expect(page.getByRole("button", { name: /^Menu akun .*Rina Wulandari/ })).toBeVisible();
    await expect(page).toHaveURL(/\/map/);
  });
});

test("the profile page renames, changes the password and ends sessions", async ({ page }) => {
  await signInAs(page, "viewer");
  await page.goto("/profile");
  await page.getByLabel("Nama").fill("Nama Baru");
  await page.getByRole("button", { name: "Simpan nama" }).click();
  await expect(page.getByRole("button", { name: /^Menu akun .*Nama Baru/ })).toBeVisible();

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
