/** The provincial share of gross revenue for a type, place and range of months. */
export interface FiscalRuleInput {
  /** Null applies to every revenue type. */
  revenueType: string | null;
  /** A province or kabupaten/kota; null applies nationally. */
  regionId: string | null;
  /** Fraction between 0 and 1. */
  rate: number;
  /** YYYY-MM, first month covered. */
  effectiveFrom: string;
  /** YYYY-MM, last month covered; null while open. */
  effectiveTo: string | null;
  reason: string;
}

export interface FiscalRule extends FiscalRuleInput {
  id: string;
  revenueTypeName: string | null;
  regionName: string | null;
  regionLevel: number | null;
  version: number;
  /** Replaced in the month it started: it never applied to anything new. */
  voided: boolean;
  createdBy: string;
  createdAt: string;
  endedBy: string | null;
  endedAt: string | null;
  endReason: string | null;
}

export interface FiscalRulePreview {
  /** The rule that ends the month before this one starts, or is void when it starts in the same month. */
  supersedes: FiscalRule | null;
  /** For a temporary rule: what applies again after it, and from which month. Null when a wider rule takes over. */
  resumes: { from: string; rate: number } | null;
  estimate: {
    from: string;
    to: string;
    affectedRegions: number;
    gross: number;
    currentShare: number;
    newShare: number;
    difference: number;
  };
  /** Payments already stored for the covered months; they keep their own rule. */
  unchangedPayments: number;
}
