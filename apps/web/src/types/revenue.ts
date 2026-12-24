export interface RevenueType {
  code: string;
  name: string;
}

/** Rows without a stated type, including every payment from before types existed. */
export const DEFAULT_REVENUE_TYPE = "setoran";
