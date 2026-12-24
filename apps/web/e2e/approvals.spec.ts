import { test, expect, type Page } from "./fixtures";

/**
 * Approvals & period locks (MSW mode). The mock layer only decodes the token,
 * so a locally minted unsigned JWT carries the role (see
 * accessibility-release.spec.ts for the storage key). MSW state lives in the
 * page, so every step after the first load navigates client-side.
 */
function unsignedJwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.`;
}

async function useToken(page: Page, claims: Record<string, unknown>) {
  await page.addInitScript((token) => {
    window.localStorage.setItem("petakeu.access_token", token);
  }, unsignedJwt(claims));
}

function approvalRow(page: Page, filename: string) {
  return page.getByTestId("approval-row").filter({ hasText: filename });
}

test.describe("Persetujuan & kunci periode", () => {
  test("admin moves a workflow from Draft to Dipublikasikan", async ({ page }) => {
    await useToken(page, { sub: "admin-e2e", role: "admin" });
    await page.goto("/admin/approvals");
    await expect(page.getByRole("heading", { name: "Persetujuan unggahan" })).toBeVisible();

    const row = approvalRow(page, "laporan-jatim-2024-08.xlsx");
    await expect(row).toHaveAttribute("data-status", "draft");
    await expect(row.getByText("Draft")).toBeVisible();

    await row.getByRole("button", { name: "Ajukan" }).click();
    await expect(row).toHaveAttribute("data-status", "under_review");
    await expect(row.getByText("Dalam Tinjauan")).toBeVisible();

    await row.getByRole("button", { name: "Tinjau" }).click();
    const dialog = page.getByRole("dialog", { name: "Tinjau unggahan" });
    await dialog.getByLabel("Catatan tinjauan").fill("Data sesuai rekap kas daerah.");
    await dialog.getByRole("button", { name: "Setujui" }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveAttribute("data-status", "approved");
    await expect(row.getByText("Disetujui")).toBeVisible();

    await row.getByRole("button", { name: "Publikasikan" }).click();
    const publishDialog = page.getByRole("alertdialog", { name: "Terbitkan data unggahan ini?" });
    await publishDialog.getByRole("button", { name: "Terbitkan" }).click();
    await expect(row).toHaveAttribute("data-status", "published");
    await expect(row.getByText("Dipublikasikan")).toBeVisible();

    // Filter tabs narrow the queue.
    await page.getByRole("tab", { name: "Dalam Tinjauan" }).click();
    await expect(page.getByText("Tidak ada unggahan pada filter ini.")).toBeVisible();
    await page.getByRole("tab", { name: "Dipublikasikan" }).click();
    await expect(approvalRow(page, "laporan-jatim-2024-08.xlsx")).toBeVisible();
  });

  test("locking a period shows Terkunci in the Topbar and blocks confirming an upload for that month", async ({ page }) => {
    await useToken(page, { sub: "admin-e2e", role: "admin" });
    await page.goto("/admin/approvals");
    await expect(page.getByRole("heading", { name: "Kunci periode" })).toBeVisible();
    await expect(page.getByText("Belum ada periode terkunci.")).toBeVisible();

    // The Topbar shows the newest period by default.
    const selectedPeriod = await page.evaluate(async () => {
      const response = await fetch("/api/geo/periods");
      const body = (await response.json()) as { data: string[] };
      return body.data[0];
    });
    expect(selectedPeriod).toMatch(/^\d{4}-\d{2}$/);
    await expect(page.getByTestId("period-locked-badge")).toHaveCount(0);

    const lockForm = page.locator("form").filter({ has: page.getByRole("button", { name: "Kunci periode" }) });
    await lockForm.getByLabel("Periode").fill(selectedPeriod);
    await lockForm.getByLabel("Alasan").fill("Tutup buku");
    await lockForm.getByRole("button", { name: "Kunci periode" }).click();
    await page.getByRole("alertdialog", { name: /^Kunci periode/ }).getByRole("button", { name: "Kunci periode" }).click();
    await expect(page.getByTestId("period-locked-badge")).toBeVisible();
    await expect(page.getByTestId("period-locked-badge")).toHaveText(/Terkunci/);

    // The mock upload stages a single 2024-09 row.
    await lockForm.getByLabel("Periode").fill("2024-09");
    await lockForm.getByRole("button", { name: "Kunci periode" }).click();
    await page.getByRole("alertdialog", { name: /^Kunci periode/ }).getByRole("button", { name: "Kunci periode" }).click();
    await expect(page.getByRole("list", { name: "Periode terkunci" }).getByRole("listitem")).toHaveCount(selectedPeriod === "2024-09" ? 1 : 2);

    // Client-side navigation keeps the in-page MSW stores.
    await page.locator("a:visible, button:visible").filter({ hasText: "Unggah Data Excel" }).first().click();
    await expect(page.getByText("Tarik berkas Excel / CSV ke area ini")).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles({
      name: "laporan-terkunci.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("kode_bps,nama_wilayah,periode,nominal,sumber\n3301,Cilacap,2024-09,1500000000,PAD\n")
    });

    await expect(page.getByTestId("upload-locked-notice")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("upload-locked-notice")).toContainText("terkunci oleh admin");
    await expect(page.getByRole("button", { name: "Konfirmasi & simpan" })).toBeDisabled();

    // The confirm endpoint itself answers 409 with the locked periods (same shape as the server).
    const confirm = await page.evaluate(async () => {
      const uploads = (await (await fetch("/api/uploads")).json()) as { data: Array<{ uploadId: string; approval: unknown }> };
      const target = uploads.data[0];
      const response = await fetch(`/api/uploads/${target.uploadId}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      return { status: response.status, body: await response.json(), approval: target.approval };
    });
    expect(confirm.approval).toBeNull();
    expect(confirm.status).toBe(409);
    expect(confirm.body.details.lockedPeriods).toEqual(["2024-09"]);
    expect(confirm.body.error).toContain("telah dikunci oleh admin");
  });

  test("a viewer gets the forbidden page on /admin/approvals", async ({ page }) => {
    await useToken(page, { sub: "viewer-e2e", role: "viewer" });
    await page.goto("/admin/approvals");
    await expect(page.getByRole("heading", { name: "Anda tidak memiliki akses ke halaman ini" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Persetujuan unggahan" })).toHaveCount(0);
  });
});
