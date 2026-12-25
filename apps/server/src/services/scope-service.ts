import { getPgPool } from '../db/postgres';
import { isRole } from '../middleware/auth';
import { AppError } from '../utils/app-error';

import type { Request } from 'express';
import type { PoolClient } from 'pg';
import type { AuthPayload } from '../middleware/auth';
import type { ApprovalScopeFilter, ScopeActor } from '../types/approval';
import type { ScopeRegion, UserScope } from '../types/scope';

/**
 * Region-scoped accounts. `user_region_scopes` (migration 014) is the single source
 * of truth. Admins and users with zero rows are unrestricted (decided, backward compatible).
 */

type Queryable = Pick<PoolClient, 'query'>;

const SCOPE_CACHE_TTL_MS = 30_000;
export const REGION_SCOPE_CODE = 'REGION_SCOPE';

const scopeCache = new Map<string, { expiresAt: number; scope: UserScope }>();

const UNRESTRICTED: UserScope = Object.freeze({ unrestricted: true, regionIds: [], provinceIds: [] }) as UserScope;

function db(client?: Queryable): Queryable {
  return client ?? getPgPool();
}

function cacheKey(actor: ScopeActor): string {
  return `${actor.id}|${actor.role}`;
}

/** Drop every cached scope of `userSub`. Called after a change. */
export function invalidateUserScope(userSub: string): void {
  const prefix = `${userSub}|`;
  for (const key of scopeCache.keys()) {
    if (key.startsWith(prefix)) scopeCache.delete(key);
  }
}

/** Test helper: forget every cached scope. */
export function clearScopeCache(): void {
  scopeCache.clear();
}

/** The caller as scope checks see it; 401 when the identity is unusable. */
export function scopeActorFromUser(user: AuthPayload | undefined): ScopeActor {
  if (!user?.sub || !isRole(user.role)) {
    throw new AppError('Tidak terautentikasi', 401);
  }
  return { id: user.sub, role: user.role };
}

export const scopeActor = (req: Request): ScopeActor => scopeActorFromUser(req.user);

async function loadScopeRows(userSub: string, client?: Queryable): Promise<string[]> {
  const result = await db(client).query<{ region_id: string }>(
    'SELECT region_id::text AS region_id FROM user_region_scopes WHERE user_sub = $1',
    [userSub],
  );
  return result.rows.map((row) => String(row.region_id));
}

/** Region ids plus all their descendants via `regions.parent_id`. */
export async function expandScope(regionIds: readonly string[], client?: Queryable): Promise<string[]> {
  const unique = [...new Set(regionIds)];
  if (unique.length === 0) return [];
  const result = await db(client).query<{ id: string }>(
    `WITH RECURSIVE scope_tree AS (
       SELECT r.id FROM regions r WHERE r.id = ANY($1::uuid[])
       UNION
       SELECT child.id FROM regions child JOIN scope_tree t ON child.parent_id = t.id
     )
     SELECT id::text AS id FROM scope_tree`,
    [unique],
  );
  return result.rows.map((row) => String(row.id));
}

async function provincesOf(regionIds: readonly string[], client?: Queryable): Promise<string[]> {
  const { rows } = await db(client).query<{ id: string }>(
    `SELECT DISTINCT (CASE WHEN level = 1 THEN id ELSE parent_id END)::text AS id
       FROM regions WHERE id = ANY($1::uuid[]) AND level IN (1, 2) ORDER BY 1`,
    [regionIds],
  );
  return rows.map((row) => row.id);
}

/** These regions with everything below them; no regions means no limit. */
export async function scopeOfRegions(chosen: readonly string[], client?: Queryable): Promise<UserScope> {
  if (chosen.length === 0) return UNRESTRICTED;
  const regionIds = (await expandScope(chosen, client)).sort();
  return { unrestricted: false, regionIds, provinceIds: await provincesOf(regionIds, client) };
}

/**
 * Effective scope of the caller: unrestricted for admins and users without rows,
 * otherwise their rows with everything below them. Cached in-process for 30 s.
 */
export async function getUserScope(actor: ScopeActor, client?: Queryable): Promise<UserScope> {
  if (actor.role === 'admin') return UNRESTRICTED;
  const key = cacheKey(actor);
  const cached = scopeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.scope;

  const scope = await scopeOfRegions(await loadScopeRows(actor.id, client), client);
  scopeCache.set(key, { expiresAt: Date.now() + SCOPE_CACHE_TTL_MS, scope });
  return scope;
}

/**
 * Scope for code paths without a request (the upload worker), role treated as operator. A missing uploader cannot have rows and
 * is therefore unrestricted, exactly like an operator with zero rows.
 */
export async function getUserScopeById(userSub: string | null | undefined, client?: Queryable): Promise<UserScope> {
  if (!userSub) return UNRESTRICTED;
  return getUserScope({ id: userSub, role: 'operator' }, client);
}

async function regionNames(regionIds: readonly string[], client?: Queryable): Promise<string[]> {
  if (regionIds.length === 0) return [];
  const result = await db(client).query<{ id: string; name: string }>(
    'SELECT id::text AS id, name FROM regions WHERE id::text = ANY($1::text[])',
    [[...regionIds]],
  );
  const byId = new Map(result.rows.map((row) => [String(row.id), String(row.name)]));
  return regionIds.map((id) => byId.get(id) ?? id);
}

export function regionScopeError(names: readonly string[], regionIds: readonly string[]): AppError {
  const label = names.length > 0 ? names.join(', ') : 'wilayah tidak dikenali';
  return new AppError(`Anda tidak memiliki akses untuk wilayah: ${label}`, 403, {
    code: REGION_SCOPE_CODE,
    regionIds: [...regionIds],
  });
}

/** True when every id is inside an already-resolved scope (unrestricted = always). */
export function isWithinScope(scope: UserScope, regionIds: readonly string[]): boolean {
  if (scope.unrestricted) return true;
  const allowed = new Set(scope.regionIds);
  return regionIds.every((id) => allowed.has(id));
}

/**
 * No-op when unrestricted. When scoped: an empty list throws (a vacuous pass
 * is NOT allowed) and any id outside the scope throws 403 `REGION_SCOPE`
 * naming the offending regions.
 */
export async function assertRegionsInScope(
  actor: ScopeActor,
  regionIds: readonly string[],
  client?: Queryable,
): Promise<void> {
  const scope = await getUserScope(actor, client);
  if (scope.unrestricted) return;
  const unique = [...new Set(regionIds)];
  if (unique.length === 0) {
    throw regionScopeError([], []);
  }
  const allowed = new Set(scope.regionIds);
  const outside = unique.filter((id) => !allowed.has(id));
  if (outside.length > 0) {
    throw regionScopeError(await regionNames(outside, client), outside);
  }
}

/**
 * SQL predicate for the upload visibility rule: an upload is visible to a
 * scoped user iff they created it OR it has at least one staged row, no staged
 * row with an unresolved (NULL) region and no staged row outside the scope.
 * Returns an empty clause when unrestricted. Placeholders start at
 * `firstParamIndex`.
 */
export function scopeFilterSql(
  actorId: string,
  scope: UserScope,
  uploadAlias: string,
  firstParamIndex: number,
): { clause: string; params: unknown[] } {
  if (scope.unrestricted) return { clause: '', params: [] };
  const a = uploadAlias;
  const actorParam = `$${firstParamIndex}`;
  const regionsParam = `$${firstParamIndex + 1}`;
  return {
    clause: `(${a}.created_by = ${actorParam} OR (
      EXISTS (SELECT 1 FROM staged_upload_rows scope_s WHERE scope_s.upload_id = ${a}.id)
      AND NOT EXISTS (
        SELECT 1 FROM staged_upload_rows scope_s
         WHERE scope_s.upload_id = ${a}.id
           AND (scope_s.region_id IS NULL OR NOT (scope_s.region_id = ANY(${regionsParam}::uuid[])))
      )
    ))`,
    params: [actorId, scope.regionIds],
  };
}

/**
 * Resolves the caller's scope once and returns the `(alias, index)` filter
 * builder that list queries (`listWorkflows`) accept; `undefined` when the
 * caller is unrestricted.
 */
export async function buildScopeFilter(actor: ScopeActor, client?: Queryable): Promise<ApprovalScopeFilter | undefined> {
  const scope = await getUserScope(actor, client);
  if (scope.unrestricted) return undefined;
  return (uploadAlias, firstParamIndex) => scopeFilterSql(actor.id, scope, uploadAlias, firstParamIndex);
}

/** Visibility predicate for one upload (see `scopeFilterSql`). */
export async function isUploadVisible(client: Queryable, uploadId: string, actor: ScopeActor): Promise<boolean> {
  const scope = await getUserScope(actor, client);
  if (scope.unrestricted) return true;
  const filter = scopeFilterSql(actor.id, scope, 'u', 2);
  const result = await client.query<{ visible: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM uploads u WHERE u.id::text = $1 AND ${filter.clause}) AS visible`,
    [uploadId, ...filter.params],
  );
  return Boolean(result.rows[0]?.visible);
}

/**
 * For approval submit/review: the upload's staged regions must all be in
 * scope. Scoped users are denied (403) when the upload has no staged rows
 * (legacy `parsed` uploads) or any unresolved staged row.
 */
export async function assertUploadRegionsInScope(client: Queryable, uploadId: string, actor: ScopeActor): Promise<void> {
  const scope = await getUserScope(actor, client);
  if (scope.unrestricted) return;
  // Naming the regions of an upload one may not see would show whose it is.
  if (!(await isUploadVisible(client, uploadId, actor))) throw new AppError('Unggahan tidak ditemukan', 404);
  const result = await client.query<{ region_id: string | null; row_count: number }>(
    `SELECT region_id::text AS region_id, COUNT(*)::int AS row_count
       FROM staged_upload_rows
      WHERE upload_id::text = $1 AND NOT excluded
      GROUP BY region_id`,
    [uploadId],
  );
  const regionIds = result.rows.map((row) => row.region_id);
  if (regionIds.length === 0 || regionIds.some((id) => id === null)) {
    throw regionScopeError([], []);
  }
  await assertRegionsInScope(actor, regionIds as string[], client);
}

// ---------------------------------------------------------------------------
// /api/me
// ---------------------------------------------------------------------------

function rowToRegion(row: Record<string, unknown>): ScopeRegion {
  return { regionId: String(row.region_id), name: String(row.name), level: Number(row.level) };
}

/** The scope of whoever sends a request. Visitors, and anyone with an unknown role, are limited to published data instead. */
export async function resolveRequestScope(req: Pick<Request, 'user'>): Promise<UserScope> {
  if (!req.user || !isRole(req.user.role) || req.user.role === 'public') return UNRESTRICTED;
  return getUserScope(scopeActorFromUser(req.user));
}

/**
 * Refuses regions outside the caller's scope. The answer is the same for a region
 * that does not exist, so it says nothing about what others work on.
 */
export function assertRequestedRegions(scope: UserScope, ids: ReadonlyArray<string | undefined>): void {
  if (scope.unrestricted) return;
  const allowed = new Set([...scope.regionIds, ...scope.provinceIds]);
  if (ids.some((id) => id !== undefined && !allowed.has(id.toLowerCase()))) {
    throw new AppError('Wilayah ini berada di luar cakupan akses Anda', 403, { code: REGION_SCOPE_CODE });
  }
}

/** SQL condition that keeps `column` inside the scope; TRUE without limits. The placeholder is `paramIndex`. */
export function regionScopePredicate(scope: UserScope, column: string, paramIndex: number): { clause: string; params: unknown[] } {
  return scope.unrestricted ? { clause: 'TRUE', params: [] } : { clause: `${column} = ANY($${paramIndex}::uuid[])`, params: [scope.regionIds] };
}

/** For lists that are cached as a whole. */
export function filterRowsToScope<Row>(scope: UserScope, rows: readonly Row[], regionIdOf: (row: Row) => string): Row[] {
  if (scope.unrestricted) return [...rows];
  const allowed = new Set([...scope.regionIds, ...scope.provinceIds]);
  return rows.filter((row) => allowed.has(regionIdOf(row)));
}

/**
 * The scope of someone who asked for work that is done later. Their role and
 * regions may have changed since, so both are read again.
 */
export async function getScopeOfRequester(userSub: string | null | undefined): Promise<UserScope> {
  if (!userSub || userSub.startsWith('system:')) return UNRESTRICTED;
  const { rows } = await getPgPool().query<{ role: string; disabled: boolean }>(
    'SELECT role, disabled_at IS NOT NULL AS disabled FROM users WHERE id::text = $1',
    [userSub],
  );
  if (rows[0]?.disabled) throw new AppError('Akun pemohon dinonaktifkan', 403);
  invalidateUserScope(userSub);
  return getUserScope({ id: userSub, role: rows[0]?.role === 'admin' ? 'admin' : 'operator' });
}

/** The topmost regions of an effective scope (ids whose parent is not in the set). */
export async function scopeTopRegions(scope: UserScope, client?: Queryable): Promise<ScopeRegion[]> {
  if (scope.unrestricted || scope.regionIds.length === 0) return [];
  const result = await db(client).query(
    `SELECT r.id::text AS region_id, r.name, r.level
       FROM regions r
      WHERE r.id::text = ANY($1::text[])
        AND (r.parent_id IS NULL OR NOT (r.parent_id::text = ANY($1::text[])))
      ORDER BY r.level, r.name`,
    [scope.regionIds],
  );
  return result.rows.map(rowToRegion);
}

export const scopeService = {
  getUserScope,
  getUserScopeById,
  expandScope,
  assertRegionsInScope,
  assertUploadRegionsInScope,
  isUploadVisible,
  scopeFilterSql,
  buildScopeFilter,
  scopeTopRegions,
  invalidateUserScope,
};
