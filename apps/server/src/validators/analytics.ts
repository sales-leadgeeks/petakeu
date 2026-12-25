import { z } from 'zod';

import { COMPARISON_MODES } from '../types/comparison';
import { DEFAULT_REVENUE_TYPE } from '../types/revenue';
import { addMonths, currentPeriod, monthCount } from '../utils/period';

import type { AmountBasis, RankingCriterion } from '../types/analytics';
import type { ComparisonMode } from '../types/comparison';

export const MAX_ANALYTICS_MONTHS = 24;
export const MAX_PROVINCE_FILTER_IDS = 100;
export const MAX_RANKING_LIMIT = 100;

const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export const analyticsPeriodSchema = z
  .string()
  .regex(PERIOD_PATTERN, 'Period must use YYYY-MM format with a valid month');

const uuidSchema = z.string().uuid('Value must be a valid UUID');

export const revenueTypeSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, 'Jenis penerimaan tidak valid');
const revenueTypesSchema = z.array(revenueTypeSchema).max(20);

export const amountBasisSchema = z.enum(['gross', 'share', 'net']);
export const rankingCriterionSchema = z.enum([
  'total',
  'average_monthly',
  'monthly_average',
  'target_achievement',
  'growth',
  'surplus',
  'deficit',
]);

const nonNegativeNumericSchema = z
  .union([z.number(), z.string().trim().min(1)])
  .transform((value) => (typeof value === 'number' ? value : Number(value)))
  .refine((value) => Number.isFinite(value), 'Target must be a finite number')
  .refine((value) => value >= 0, 'Target must be non-negative');

export const analyticsOverviewQuerySchema = z.object({
  period: analyticsPeriodSchema.optional(),
  from: analyticsPeriodSchema.optional(),
  to: analyticsPeriodSchema.optional(),
  provinceIds: z.array(uuidSchema).max(MAX_PROVINCE_FILTER_IDS).optional(),
  revenueTypes: revenueTypesSchema.optional(),
  amountBasis: amountBasisSchema.optional(),
  rankingCriterion: rankingCriterionSchema.optional(),
  cmp: z.enum(COMPARISON_MODES).optional(),
  // `ranking` and `metric` are accepted as aliases for clients that use the
  // shorter query names. They are normalized before reaching the service.
  ranking: rankingCriterionSchema.optional(),
  criterion: rankingCriterionSchema.optional(),
  metric: amountBasisSchema.optional(),
});

export const analyticsRankingQuerySchema = z.object({
  period: analyticsPeriodSchema.optional(),
  from: analyticsPeriodSchema.optional(),
  to: analyticsPeriodSchema.optional(),
  provinceIds: z.array(uuidSchema).max(MAX_PROVINCE_FILTER_IDS).optional(),
  revenueTypes: revenueTypesSchema.optional(),
  amountBasis: amountBasisSchema.optional(),
  rankingCriterion: rankingCriterionSchema.optional(),
  ranking: rankingCriterionSchema.optional(),
  criterion: rankingCriterionSchema.optional(),
  metric: amountBasisSchema.optional(),
  limit: z.coerce.number().int().min(1).max(MAX_RANKING_LIMIT).optional(),
});

export const targetRegistrationSchema = z
  .object({
    regionId: uuidSchema,
    period: analyticsPeriodSchema,
    revenueType: revenueTypeSchema.default(DEFAULT_REVENUE_TYPE),
    target: nonNegativeNumericSchema,
  })
  .strict();

export const REPORTING_NOTE_MAX_LENGTH = 2000;

export const reportingNoteSchema = z
  .object({
    note: z.string().trim().min(1, 'Catatan wajib diisi').max(REPORTING_NOTE_MAX_LENGTH, 'Catatan maksimal 2000 karakter'),
  })
  .strict();

export const reportingNoteParamsSchema = z.object({
  regionId: uuidSchema,
  period: analyticsPeriodSchema,
});

export const targetListQuerySchema = z.object({
  regionId: uuidSchema.optional(),
  period: analyticsPeriodSchema.optional(),
  from: analyticsPeriodSchema.optional(),
  to: analyticsPeriodSchema.optional(),
  provinceIds: z.array(uuidSchema).max(MAX_PROVINCE_FILTER_IDS).optional(),
  revenueTypes: revenueTypesSchema.optional(),
});

export type AnalyticsOverviewQueryInput = z.infer<typeof analyticsOverviewQuerySchema>;
export type AnalyticsRankingQueryInput = z.infer<typeof analyticsRankingQuerySchema>;
export type TargetRegistrationInput = z.infer<typeof targetRegistrationSchema>;
export type ReportingNoteInput = z.infer<typeof reportingNoteSchema>;
export type TargetListQueryInput = z.infer<typeof targetListQuerySchema>;

function getSingleQueryValue(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) return value.length === 1 ? value[0] : value;
  return value;
}

function parseList(value: unknown): unknown {
  const single = getSingleQueryValue(value);
  if (single === undefined) return undefined;
  if (typeof single !== 'string') return single;

  const values = single
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  return values.length > 0 ? values : undefined;
}

function normalizeQueryObject(input: Record<string, unknown>, includeRegionId: boolean): Record<string, unknown> {
  const normalized: Record<string, unknown> = {
    period: getSingleQueryValue(input.period),
    from: getSingleQueryValue(input.from),
    to: getSingleQueryValue(input.to),
    provinceIds: parseList(input.provinceIds),
    revenueTypes: parseList(input.revenueTypes ?? input.revenueType),
    amountBasis: getSingleQueryValue(input.amountBasis ?? input.metric),
    rankingCriterion: getSingleQueryValue(input.rankingCriterion ?? input.ranking ?? input.criterion),
    cmp: getSingleQueryValue(input.cmp),
    ranking: getSingleQueryValue(input.ranking),
    criterion: getSingleQueryValue(input.criterion),
    metric: getSingleQueryValue(input.metric),
    limit: getSingleQueryValue(input.limit),
  };

  if (includeRegionId) {
    normalized.regionId = getSingleQueryValue(input.regionId);
  }

  return normalized;
}

export function comparePeriods(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function rangeIssue(message: string): z.ZodError {
  return new z.ZodError([{ code: z.ZodIssueCode.custom, path: ['from'], message }]);
}

function normalizeRankingCriterion(value: string): RankingCriterion {
  return value === 'monthly_average' ? 'average_monthly' : value as RankingCriterion;
}

export function normalizeAnalyticsOverviewQuery(
  input: Record<string, unknown>,
  now: Date = new Date(),
): AnalyticsOverviewQueryInput & {
  period: string;
  from: string;
  to: string;
  provinceIds: string[];
  revenueTypes: string[];
  amountBasis: AmountBasis;
  rankingCriterion: RankingCriterion;
  comparison?: ComparisonMode;
} {
  const parsed = analyticsOverviewQuerySchema.parse(normalizeQueryObject(input, false));
  const period = parsed.period ?? parsed.to ?? currentPeriod(now);
  const to = parsed.to ?? period;
  const from = parsed.from ?? addMonths(to, -11);

  if (comparePeriods(from, to) > 0) {
    throw rangeIssue('from must be less than or equal to to');
  }

  if (monthCount(from, to) > MAX_ANALYTICS_MONTHS) {
    throw rangeIssue(`Analytics range cannot exceed ${MAX_ANALYTICS_MONTHS} months`);
  }

  return {
    ...parsed,
    period,
    from,
    to,
    provinceIds: parsed.provinceIds ?? [],
    revenueTypes: parsed.revenueTypes ?? [],
    amountBasis: parsed.amountBasis ?? parsed.metric ?? 'gross',
    rankingCriterion: normalizeRankingCriterion(parsed.rankingCriterion ?? parsed.ranking ?? parsed.criterion ?? 'total'),
    comparison: parsed.cmp,
  };
}

export function normalizeAnalyticsRankingQuery(
  input: Record<string, unknown>,
  now: Date = new Date(),
): AnalyticsRankingQueryInput & {
  period: string;
  from: string;
  to: string;
  provinceIds: string[];
  revenueTypes: string[];
  amountBasis: AmountBasis;
  rankingCriterion: RankingCriterion;
  limit: number;
} {
  const normalized = normalizeQueryObject(input, false);
  const parsed = analyticsRankingQuerySchema.parse(normalized);
  const period = parsed.period ?? parsed.to ?? currentPeriod(now);
  const to = parsed.to ?? period;
  const from = parsed.from ?? to;

  if (comparePeriods(from, to) > 0) {
    throw rangeIssue('from must be less than or equal to to');
  }

  if (monthCount(from, to) > MAX_ANALYTICS_MONTHS) {
    throw rangeIssue(`Analytics range cannot exceed ${MAX_ANALYTICS_MONTHS} months`);
  }

  return {
    ...parsed,
    period,
    from,
    to,
    provinceIds: parsed.provinceIds ?? [],
    revenueTypes: parsed.revenueTypes ?? [],
    amountBasis: parsed.amountBasis ?? parsed.metric ?? 'gross',
    rankingCriterion: normalizeRankingCriterion(parsed.rankingCriterion ?? parsed.ranking ?? parsed.criterion ?? 'total'),
    limit: parsed.limit ?? MAX_RANKING_LIMIT,
  };
}

export function normalizeTargetListQuery(input: Record<string, unknown>): TargetListQueryInput & { provinceIds: string[]; revenueTypes: string[] } {
  const parsed = targetListQuerySchema.parse(normalizeQueryObject(input, true));

  if (parsed.from && parsed.to && comparePeriods(parsed.from, parsed.to) > 0) {
    throw rangeIssue('from must be less than or equal to to');
  }

  return {
    ...parsed,
    provinceIds: parsed.provinceIds ?? [],
    revenueTypes: parsed.revenueTypes ?? [],
  };
}
