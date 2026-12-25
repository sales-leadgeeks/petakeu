import { describe, expect, it } from "vitest";

import { reportRequestSchema } from "./report";

const validPngDataUri = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("branded report validation", () => {
  it("accepts bounded PDF branding and normalizes the logo shape", () => {
    const result = reportRequestSchema.safeParse({
      period: "2026-08",
      regionIds: ["11111111-1111-4111-8111-111111111111"],
      format: "pdf",
      branding: {
        organizationName: "Badan Pendapatan Daerah",
        header: "Ringkasan eksekutif",
        footer: "Dokumen resmi",
        signatureText: "Kepala Badan",
        logo: validPngDataUri
      }
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.branding?.logo).toEqual({ dataUri: validPngDataUri });
    }
  });

  it("rejects branding on Excel reports and unsafe logo input", () => {
    const excelResult = reportRequestSchema.safeParse({
      period: "2026-08",
      regionIds: ["11111111-1111-4111-8111-111111111111"],
      format: "excel",
      branding: { organizationName: "Badan Pendapatan Daerah" }
    });
    const unsafeLogoResult = reportRequestSchema.safeParse({
      period: "2026-08",
      regionIds: ["11111111-1111-4111-8111-111111111111"],
      format: "pdf",
      branding: { logo: "https://example.com/logo.png" }
    });

    expect(excelResult.success).toBe(false);
    expect(unsafeLogoResult.success).toBe(false);
    // Only the first bytes of a PNG: what follows them once brought the server down.
    const damaged = `data:image/png;base64,${Buffer.from("89504e470d0a1a0a", "hex").toString("base64")}`;
    expect(reportRequestSchema.safeParse({ period: "2026-08", format: "pdf", branding: { logo: damaged } }).success).toBe(false);
  });

  it("normalizes the range, province, ranking, and amount-basis report contract", () => {
    const result = reportRequestSchema.safeParse({
      periodFrom: "2026-01",
      periodTo: "2026-03",
      regionId: "11111111-1111-4111-8111-111111111111",
      provinceIds: ["11111111-1111-4111-8111-111111111111"],
      format: "excel",
      rankingCriterion: "surplus",
      amountBasis: "share",
      reportType: "full",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toMatchObject({
        period: "2026-03",
        periodFrom: "2026-01",
        periodTo: "2026-03",
        regionIds: ["11111111-1111-4111-8111-111111111111"],
        rankingCriterion: "surplus",
        amountBasis: "share",
      });
    }
  });

  it("accepts legacy frontend aliases for range, ranking, and report type", () => {
    const result = reportRequestSchema.safeParse({
      period: "2026-03",
      from: "2026-01",
      to: "2026-03",
      regionIds: ["11111111-1111-4111-8111-111111111111"],
      format: "pdf",
      ranking: "monthly_average",
      reportType: "executive_summary",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.periodFrom).toBe("2026-01");
      expect(result.data.periodTo).toBe("2026-03");
      expect(result.data.rankingCriterion).toBe("average_monthly");
      expect(result.data.reportType).toBe("executive-summary");
    }
  });
});
