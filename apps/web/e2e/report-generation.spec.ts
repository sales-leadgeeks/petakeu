import { expect, mockAuthorization, signInAs, test } from "./fixtures";

test.describe("Laporan saya (/reports)", () => {
  test("viewer submits a report, sees it complete with a working Unduh link, and polling stops", async ({ page }) => {
    await signInAs(page, "viewer");

    const reportListRequests: number[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" && /\/api(\/v1)?\/reports$/.test(url.pathname)) {
        reportListRequests.push(Date.now());
      }
    });

    await page.goto("/reports");
    await expect(page.getByRole("heading", { name: "Laporan saya" })).toBeVisible();
    await expect(page.getByText("Belum ada laporan yang Anda minta.")).toBeVisible();

    // A job created by someone else stays invisible.
    const created = await page.evaluate(async (authorization) => {
      const response = await fetch("/api/reports/export", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: authorization },
        body: JSON.stringify({ period: "2025-08", regionIds: ["3301"], format: "excel" })
      });
      return response.status;
    }, mockAuthorization({ sub: "someone-else", role: "admin" }));
    expect(created).toBeLessThan(300);

    // ProvinceMultiSelect: a searchable listbox of checkbox options.
    const provinceList = page.getByRole("listbox", { name: "Pilih provinsi untuk laporan" });
    await expect(provinceList.getByRole("option").first()).toBeAttached();
    await provinceList.getByRole("option").first().click();
    await page.getByRole("button", { name: "Buat laporan" }).click();

    await expect(page.getByText("Laporan dimasukkan ke antrean").first()).toBeVisible();
    const rows = page.getByTestId("report-job-row");
    await expect(rows).toHaveCount(1, { timeout: 4_000 });
    await expect(rows.first()).toHaveAttribute("data-status", "completed", { timeout: 10_000 });
    await expect(rows.first().getByText("Selesai")).toBeVisible();
    await expect(page.getByText(/siap diunduh/)).toBeVisible();

    const [download] = await Promise.all([page.waitForEvent("download"), rows.first().getByRole("button", { name: /Unduh laporan/ }).click()]);
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);

    // No active jobs -> no further list polling.
    const settledCount = reportListRequests.length;
    await page.waitForTimeout(5_000);
    expect(reportListRequests.length).toBe(settledCount);
  });
});
