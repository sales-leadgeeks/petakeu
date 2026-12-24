export type RegionLevel = "province" | "regency";

export interface Region {
  id: string;
  code: string;
  name: string;
  level: RegionLevel;
  parentId?: string;
}
