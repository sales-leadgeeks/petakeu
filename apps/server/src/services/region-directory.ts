import { regionNameKey } from '../utils/region-name';

export interface DirectoryRegion {
  id: string;
  code: string;
  kemendagriCode: string | null;
  name: string;
  level: number;
  parentId: string | null;
}

export interface DirectoryAlias {
  /** As stored: lower case, letters and digits only. */
  normalizedAlias: string;
  regionId: string;
  level: number;
  /** Province the alias is limited to, or null when it applies everywhere. */
  parentId: string | null;
}

export interface RegionList {
  regions: DirectoryRegion[];
  aliases: DirectoryAlias[];
}

interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

function compact(value: string): string {
  return value.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** In-memory lookup over every region and alias, for resolving many rows at once. */
export class RegionDirectory {
  private readonly byId = new Map<string, DirectoryRegion>();
  private readonly byCode = new Map<string, DirectoryRegion>();
  private readonly byKemendagriCode = new Map<string, DirectoryRegion>();
  private readonly byName = new Map<string, DirectoryRegion[]>();
  private readonly byAlias = new Map<string, DirectoryAlias[]>();

  constructor(regions: Iterable<DirectoryRegion>, aliases: Iterable<DirectoryAlias> = []) {
    for (const region of regions) {
      this.byId.set(region.id, region);
      this.byCode.set(region.code, region);
      if (region.kemendagriCode) this.byKemendagriCode.set(region.kemendagriCode, region);
      push(this.byName, regionNameKey(region.name).key, region);
    }
    for (const alias of aliases) push(this.byAlias, alias.normalizedAlias, alias);
  }

  static async load(db: Queryable): Promise<RegionDirectory> {
    const { regions, aliases } = await RegionDirectory.list(db);
    return new RegionDirectory(regions, aliases);
  }

  /** What a directory is made from, for a thread that has no database. */
  static async list(db: Queryable): Promise<RegionList> {
    const regions = await db.query(
      `SELECT id::text, code_bps AS code, code_kemendagri AS "kemendagriCode", name, level, parent_id::text AS "parentId" FROM regions`,
    );
    const aliases = await db.query(
      `SELECT normalized_alias AS "normalizedAlias", region_id::text AS "regionId", level, parent_id::text AS "parentId"
         FROM region_aliases WHERE active`,
    );
    return { regions: regions.rows as unknown as DirectoryRegion[], aliases: aliases.rows as unknown as DirectoryAlias[] };
  }

  get(id: string | null): DirectoryRegion | null {
    return (id && this.byId.get(id)) || null;
  }

  /**
   * "3374" is a BPS code; "33.74" is the Kemendagri form. The two systems reuse
   * each other's digits for different places, so only the dot decides which one
   * is meant. Codes replaced by BPS are kept as aliases.
   */
  findByCode(value: string): DirectoryRegion | null {
    const code = value.trim();
    if (/^\d{2}\.\d{2}$/.test(code)) return this.byKemendagriCode.get(code) ?? null;
    const direct = this.byCode.get(code);
    if (direct) return direct;
    const aliases = /^\d+$/.test(code) ? this.byAlias.get(code) ?? [] : [];
    return aliases.length === 1 ? this.get(aliases[0].regionId) : null;
  }

  findByName(value: string, scope: { level?: number; provinceId?: string | null } = {}): DirectoryRegion[] {
    const { key, kind } = regionNameKey(value);
    if (!key) return [];
    const inScope = (region: DirectoryRegion | null): region is DirectoryRegion =>
      region !== null &&
      (scope.level === undefined || region.level === scope.level) &&
      (!scope.provinceId || region.parentId === scope.provinceId || region.id === scope.provinceId);

    const found = new Map<string, DirectoryRegion>();
    for (const aliasKey of new Set([compact(value), key])) {
      for (const alias of this.byAlias.get(aliasKey) ?? []) {
        if (alias.parentId && scope.provinceId && alias.parentId !== scope.provinceId) continue;
        const region = this.get(alias.regionId);
        if (inScope(region)) found.set(region.id, region);
      }
    }
    for (const region of this.byName.get(key) ?? []) {
      // "Kota Magelang" must not match "Kabupaten Magelang"; plain "Magelang" matches both.
      if (kind && region.level === 2 && regionNameKey(region.name).kind !== kind) continue;
      if (inScope(region)) found.set(region.id, region);
    }
    return [...found.values()];
  }

  isWithin(regionId: string, ancestorId: string): boolean {
    for (let region = this.get(regionId); region; region = this.get(region.parentId)) {
      if (region.id === ancestorId) return true;
    }
    return false;
  }
}
