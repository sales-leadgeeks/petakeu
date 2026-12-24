import { test, expect, type Page } from "./fixtures";

/**
 * Reporting-matrix cell notes (MSW mode). The mock layer only decodes the
 * token, so a locally minted unsigned JWT carries the role. MSW state
 * (`notesStore`) lives in the page, so the note flow stays on one page load.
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

function firstCellButton(page: Page) {
  return page.getByRole("button", { name: /^Lihat detail / }).first();
}

test.describe("Catatan matriks pelaporan", () => {
  test("operator saves a note, reopens the cell and sees it with the indicator", async ({ page }) => {
    await useToken(page, { sub: "operator-e2e", role: "operator" });
    await page.goto("/analytics");

    const cell = firstCellButton(page);
    // First load compiles the lazy analytics chunk on a cold dev server.
    await expect(cell).toBeVisible({ timeout: 30_000 });
    const label = (await cell.getAttribute("aria-label")) ?? "";
    await expect(page.getByTestId("reporting-note-indicator")).toHaveCount(0);

    await cell.click();
    const drawer = page.getByRole("dialog", { name: "Detail pelaporan" });
    const textarea = drawer.getByLabel("Catatan", { exact: true });
    await expect(textarea).toBeVisible();
    await textarea.fill("Data tertunda");
    await drawer.getByRole("button", { name: "Simpan" }).click();
    await expect(drawer.getByTestId("reporting-note-meta")).toContainText("operator-e2e");
    await drawer.getByRole("button", { name: "Tutup detail pelaporan" }).click();
    await expect(drawer).toBeHidden();

    // The overview refetch marks the cell; its label gains "(ada catatan)".
    const notedCell = page.getByRole("button", { name: `${label} (ada catatan)` });
    await expect(notedCell).toBeVisible();
    await expect(notedCell.getByTestId("reporting-note-indicator")).toBeVisible();

    await notedCell.click();
    await expect(drawer.getByLabel("Catatan", { exact: true })).toHaveValue("Data tertunda");
    await expect(drawer.getByTestId("reporting-note-meta")).toContainText("Diperbarui oleh operator-e2e");
  });

  test("viewer sees the note panel read-only without a textarea", async ({ page }) => {
    await useToken(page, { sub: "viewer-e2e", role: "viewer" });
    await page.goto("/analytics");

    await expect(firstCellButton(page)).toBeVisible({ timeout: 30_000 });
    await firstCellButton(page).click();
    const drawer = page.getByRole("dialog", { name: "Detail pelaporan" });
    await expect(drawer.getByRole("region", { name: "Catatan pelaporan" })).toBeVisible();
    await expect(drawer.getByText("Belum ada catatan.")).toBeVisible();
    await expect(drawer.locator("textarea")).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: "Simpan" })).toHaveCount(0);

    const status = await page.evaluate(async () => {
      const token = window.localStorage.getItem("petakeu.access_token");
      const response = await fetch("/api/analytics/reporting-matrix/any-region/2024-01/note", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ note: "x" })
      });
      return response.status;
    });
    expect(status).toBe(403);
  });
});
