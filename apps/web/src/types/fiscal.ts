/** RankFin league entry (`GET /rankfin/league?periode=`). Score is a 0-1000 ratio; no rupiah. */
export interface LeagueItem {
  regionId: string;
  regionName: string;
  /** Not for visitors: a share of the largest amount. */
  score?: number;
  tier: "gold" | "silver" | "bronze";
  rank: number;
  badges: string[];
}

export type RiskCategory = "red" | "orange" | "green" | "unreported";

/** DefisitWatch entry (`GET /defisitwatch/watchlist?periode=`). No rupiah. */
export interface WatchlistItem {
  regionId: string;
  regionName: string;
  /** Null for a region that did not report: missing data is not a risk score. */
  irf: number | null;
  category: RiskCategory;
  topReason: string;
}
