import { test, expect, type Page } from "./fixtures";

/**
 * Saved views (MSW mode, `savedViewsStore` keyed by the decoded token `sub`).
 * MSW state lives in the page, so after the first load every step navigates
 * client-side (sidebar links and the menu itself).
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

function menu(page: Page) {
  return page.getByTestId("saved-views-menu");
}

test.describe("Tampilan tersimpan", () => {
  test("viewer saves an analytics view, loads it from /map and deletes it", async ({ page }) => {
    await useToken(page, { sub: "viewer-e2e", role: "viewer" });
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
    await useToken(page, { sub: "viewer-a", role: "viewer" });
    await page.goto("/analytics");
    await expect(menu(page)).toBeVisible({ timeout: 30_000 });

    const result = await page.evaluate(async () => {
      const bearer = (sub: string) => {
        const encode = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
        return `Bearer ${encode({ alg: "none" })}.${encode({ sub, role: "viewer" })}.`;
      };
      const created = await fetch("/api/saved-views", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: bearer("viewer-b") },
        body: JSON.stringify({ page: "map", name: "Milik B", params: { period: "2025-06" } })
      }).then((response) => response.json() as Promise<{ data: { id: string } }>);
      const listA = await fetch("/api/saved-views", { headers: { Authorization: bearer("viewer-a") } }).then(
        (response) => response.json() as Promise<{ data: unknown[] }>
      );
      const deleteAsA = await fetch(`/api/saved-views/${created.data.id}`, {
        method: "DELETE",
        headers: { Authorization: bearer("viewer-a") }
      });
      const tooLong = await fetch("/api/saved-views", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: bearer("viewer-a") },
        body: JSON.stringify({ page: "map", name: "x".repeat(81), params: {} })
      });
      return { listA: listA.data.length, deleteAsA: deleteAsA.status, tooLong: tooLong.status };
    });

    expect(result).toEqual({ listA: 0, deleteAsA: 404, tooLong: 400 });
  });
});
