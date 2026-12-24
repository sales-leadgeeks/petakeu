export type RegionLevel = "province" | "regency" | "district" | "village";

export interface Region {
  id: string;
  code: string;
  name: string;
  level: RegionLevel;
  parentId?: string;
}

export interface RegionListParams {
  level?: RegionLevel;
  parent?: string;
}

export interface TrendPoint {
  period: string;
  amount: number;
}

export interface RegionSummary {
  region: Region;
  from: string;
  to: string;
  /** Null when no month in the range was reported. */
  totalAmount: number | null;
  shareAmount: number | null;
  netAmount: number | null;
  /** Reported months only. */
  trend: TrendPoint[];
  monthlyBreakdown: Array<{ period: string; amount: number; shareAmount: number; netAmount: number }>;
  lastUpdated: string;
}
