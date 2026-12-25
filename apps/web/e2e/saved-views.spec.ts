import { test, expect, type Page, mockAuthorization, signInAs } from "./fixtures";

/**
 * Saved views (MSW mode, `savedViewsStore` keyed by account).
 * MSW state lives in the page, so after the first load every step navigates
 * client-side (sidebar links and the menu itself).
 */
function menu(page: Page) {
  return page.getByTestId("saved-views-menu");
}

test.describe("Tampilan tersimpan", () => {
  test("viewer saves an analytics view, loads it from /map and deletes it", async ({ page }) => {
    await signInAs(page, { sub: "viewer-e2e", role: "viewer" });
    await page.goto("/analytics?from=2025-01&to=2025-06&rank=growth");

    // First load may compile the lazy analytics chunk on a cold dev server.
    await expect(menu(page)).toBeVisible({ timeout: 30_000 });
    const savedUrl = new URL(page.url());
    expect(savedUrl.searchParams.get("from")).toBe("2025-01");
    expect(savedUrl.searchParams.get("to")).toBe("2025-06");
    expect(savedUrl.searchParams.get("rank")).toBe("growth");

    await menu(page).getByRole("button", { name: "Tampilan tersimpan" }).click();
    await menu(page).getByRole("button", { name: "Simpan tampilan ini" }).click();
    const nameInput = menu(page).getByLabel("Nama tampilan");
    await expect(nameInput).toHaveAttribute("maxlength", "80");
    await nameInput.fill("Pertumbuhan semester 1");
    await menu(page).getByRole("button", { name: "Simpan", exact: true }).click();
    await expect(menu(page).getByTestId("saved-view-item").filter({ hasText: "Pertumbuhan semester 1" })).toBeVisible();

    // Navigate away client-side.
    await page.getByRole("navigation").getByRole("button", { name: "Peta Panas" }).click();
    await expect(page).toHaveURL(/\/map/);
    await expect(menu(page)).toBeVisible({ timeout: 30_000 });

    await menu(page).getByRole("button", { name: "Tampilan tersimpan" }).click();
    await menu(page).getByTestId("saved-view-item").filter({ hasText: "Pertumbuhan semester 1" }).getByRole("button").first().click();

    await expect(page).toHaveURL(`${savedUrl.pathname}${savedUrl.search}`);
    await expect(page.getByLabel("Dari")).toHaveValue("2025-01");
    await expect(page.getByLabel("Sampai")).toHaveValue("2025-06");
    await expect(page.getByLabel("Peringkat")).toHaveValue("growth");

    // Delete removes it.
    await menu(page).getByRole("button", { name: "Tampilan tersimpan" }).click();
    await menu(page).getByRole("button", { name: "Hapus tampilan Pertumbuhan semester 1" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Hapus" }).click();
    await expect(menu(page).getByTestId("saved-view-item")).toHaveCount(0);
    await expect(menu(page).getByText("Belum ada tampilan tersimpan.")).toBeVisible();
  });

  test("another user's view is not listed and cannot be deleted", async ({ page }) => {
    await signInAs(page, { sub: "viewer-a", role: "viewer" });
    await page.goto("/analytics");
    await expect(menu(page)).toBeVisible({ timeout: 30_000 });

    const result = await page.evaluate(async ({ a, b }) => {
      const created = await fetch("/api/saved-views", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: b },
        body: JSON.stringify({ page: "map", name: "Milik B", params: { period: "2025-06" } })
      }).then((response) => response.json() as Promise<{ data: { id: string } }>);
      const listA = await fetch("/api/saved-views", { headers: { Authorization: a } }).then(
        (response) => response.json() as Promise<{ data: unknown[] }>
      );
      const deleteAsA = await fetch(`/api/saved-views/${created.data.id}`, {
        method: "DELETE",
        headers: { Authorization: a }
      });
      const tooLong = await fetch("/api/saved-views", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: a },
        body: JSON.stringify({ page: "map", name: "x".repeat(81), params: {} })
      });
      return { listA: listA.data.length, deleteAsA: deleteAsA.status, tooLong: tooLong.status };
    }, { a: mockAuthorization({ sub: "viewer-a", role: "viewer" }), b: mockAuthorization({ sub: "viewer-b", role: "viewer" }) });

    expect(result).toEqual({ listA: 0, deleteAsA: 404, tooLong: 400 });
  });

  test("a view shared with the team is open to others, but only its owner changes it", async ({ page }) => {
    await signInAs(page, { sub: "viewer-a", role: "viewer" });
    await page.goto("/map");
    await expect(menu(page)).toBeVisible({ timeout: 30_000 });
    await page.evaluate(async (authorization) => {
      await fetch("/api/saved-views", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: authorization },
        body: JSON.stringify({ page: "analytics", name: "Rapat bulanan", params: { from: "2025-01" }, visibility: "team" })
      });
    }, mockAuthorization({ sub: "viewer-b", role: "viewer" }));
    await menu(page).getByRole("button", { name: "Tampilan tersimpan" }).click();

    // One's own view: named, then renamed and shared.
    await menu(page).getByRole("button", { name: "Simpan tampilan ini" }).click();
    await menu(page).getByLabel("Nama tampilan").fill("Peta saya");
    await menu(page).getByRole("button", { name: "Simpan", exact: true }).click();
    await menu(page).getByRole("button", { name: "Ubah tampilan Peta saya" }).click();
    await menu(page).getByLabel("Nama tampilan").fill("Peta kami");
    await menu(page).getByLabel("Bagikan ke tim").check();
    await menu(page).getByRole("button", { name: "Simpan", exact: true }).click();
    await expect(menu(page).getByTestId("saved-view-item").filter({ hasText: "Peta kami" })).toContainText("Tim, oleh Akun Contoh");

    const shared = menu(page).getByTestId("saved-view-item").filter({ hasText: "Rapat bulanan" });
    await expect(shared.getByRole("button")).toHaveCount(1);
    await shared.getByRole("button").click();
    await expect(page).toHaveURL(/\/analytics\?from=2025-01/);
  });
});
