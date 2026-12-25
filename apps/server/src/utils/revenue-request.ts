import { Request } from 'express';

import { isPublicRole } from '../middleware/auth';
import { areRevenueTypes } from '../services/fiscal-rule-service';
import { assertRequestedRegions, resolveRequestScope } from '../services/scope-service';
import { COMPARISON_MODES } from '../types/comparison';

import { AppError } from './app-error';
import { currentPeriod, PERIOD_PATTERN } from './period';

import type { RevenueFilter } from '../services/revenue-read-model';
import type { ComparisonMode } from '../types/comparison';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** A YYYY-MM query parameter; the current month in Jakarta when absent. */
export function periodParam(req: Request, name = 'period'): string {
  const value = req.query[name];
  if (value === undefined || value === '') return currentPeriod();
  const period = text(value);
  if (!period || !PERIOD_PATTERN.test(period)) throw new AppError(`Parameter ${name} harus berformat YYYY-MM`, 400);
  return period;
}

export function optionalPeriodParam(req: Request, name: string): string | undefined {
  return req.query[name] === undefined || req.query[name] === '' ? undefined : periodParam(req, name);
}

/** `cmp`: what to compare the period with, or nothing. */
export function comparisonParam(req: Request): ComparisonMode | undefined {
  const mode = text(req.query.cmp);
  if (mode === undefined) return undefined;
  if (!(COMPARISON_MODES as readonly string[]).includes(mode)) throw new AppError('Parameter cmp harus yoy, mom, atau qoq', 400);
  return mode as ComparisonMode;
}

export function uuidParam(value: unknown, message: string): string {
  const id = text(value);
  if (!id || !UUID.test(id)) throw new AppError(message, 400);
  // PostgreSQL ignores case here, so comparisons in code must not depend on it.
  return id.toLowerCase();
}

/** `PUBLIC_REQUIRES_PUBLISHED` (default true): visitors see only published data. */
export function publicRequiresPublished(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PUBLIC_REQUIRES_PUBLISHED?.trim().toLowerCase() !== 'false';
}

/** The caller's regions as a filter. Refuses `requested` regions outside them. */
export async function scopeFilter(req: Request, requested: ReadonlyArray<string | undefined> = []): Promise<Pick<RevenueFilter, 'scope'>> {
  const scope = await resolveRequestScope(req);
  assertRequestedRegions(scope, requested);
  return scope.unrestricted ? {} : { scope: scope.regionIds };
}

/** What this caller may see, plus the `revenueTypes` and `provinceIds` filters. Refuses `requested` regions outside their scope. */
export async function revenueFilter(req: Request, requested: ReadonlyArray<string | undefined> = []): Promise<RevenueFilter> {
  const types = text(req.query.revenueTypes ?? req.query.revenueType)
    ?.split(',')
    .map((type) => type.trim())
    .filter(Boolean);
  // Also those that do not exist: each would get answers of its own in the cache.
  if (types?.length && !(await areRevenueTypes(types))) throw new AppError('Jenis penerimaan tidak dikenali', 400);
  const provinces = text(req.query.provinceIds)?.split(',').map((id) => uuidParam(id, 'Parameter provinceIds harus berisi ID provinsi'));
  return {
    publishedOnly: isPublicRole(req) && publicRequiresPublished(),
    ...(types?.length ? { revenueTypes: [...new Set(types)].sort() } : {}),
    ...(provinces ? { provinceIds: provinces } : {}),
    ...(await scopeFilter(req, [...requested, ...(provinces ?? [])])),
  };
}
