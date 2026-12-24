import { allRegions } from "./data/scenarios";

import type { ScopeRegion } from "../types/scope";

/** Mock of `user_region_scopes`, by account id. No entry means all regions. */
export const scopesStore = new Map<string, string[]>([["operator-jatim", ["prov-35"]]]);

export function mockRegionRef(regionId: string): ScopeRegion {
  const region = allRegions.find((item) => item.id === regionId);
  return { regionId, name: region?.name ?? regionId, level: region?.level === "province" ? 1 : 2 };
}
