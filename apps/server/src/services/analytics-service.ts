import { getPgPool } from '../db/postgres';
import { getCached, invalidateCaches } from '../db/redis';
import { AppError } from '../utils/app-error';
import { logger } from '../utils/logger';
import { percentOf, subtractAmounts, sumAmounts, toAmount } from '../utils/money';
import { addMonths, jakartaDate, listMonths, monthCount, previousRange } from '../utils/period';

import { anomalyRange, findAnomaly } from './anomaly-service';
import { assertFiscalPeriodUnlocked } from './approval-service';
import { logAudit } from './audit-service';
import { compare, comparisonWindows } from './comparison-service';
import {
  SqlParams,
  deriveMetrics,
  fetchRegionSeries,
  fetchRegionWindows,
  filterKey,
  monthlyRevenueSql,
  monthlyTargetSql,
  regionsSql,
  refreshTargets,
  rankRegions,
  regionConditionSql,
  targetTotals,
  type RegionMetrics,
  type RegionSeries,
  type RegionWindows,
  type RevenueFilter,
} from './revenue-read-model';
import { assertRegionsInScope } from './scope-service';

import type { ScopeActor } from '../types/approval';
import type {
  AnalyticsMonthlyTrendPoint,
  AnalyticsAnomaly,
  AnalyticsOverview,
  AnalyticsOverviewKpis,
  AnalyticsOverviewParams,
  AnalyticsProvinceComparison,
  AnalyticsRankedRegion,
  AnalyticsRankingParams,
  AnalyticsRankingsResponse,
  AnalyticsRegionMetric,
  ReportingMatrix,
  ReportingMatrixDetail,
  ReportingMatrixNote,
  ReportingMatrixRegion,
  ReportingMatrixStatus,
  ReportingNoteAuditContext,
  RevenueTarget,
  RevenueTargetInput,
  TargetListParams,
  ValidationFinding,
} from '../types/analytics';
import type { ComparisonWindows } from '../types/comparison';

const OVERVIEW_CACHE_TTL_SECONDS = 120;
const TARGET_LIST_CACHE_TTL_SECONDS = 120;
const TOP_REGION_LIMIT = 10;
/** Every kabupaten/kota with every type for one month fits. */
const TARGET_LIST_LIMIT = 5000;
/** Reports for a month are due by this day of the same month. */
const REPORT_DUE_DAY = 15;

interface TrendRow {
  period: string;
  actual: string | null;
  targeted_gross: string | null;
  target: string | null;
  reported: number;
}

interface MatrixRow {
  region_id: string;
  region_name: string;
  province_id: string | null;
  province_name: string | null;
  period: string;
  actual: string | number | null;
  gross_amount: string | number | null;
  share_amount: string | number | null;
  net_amount: string | number | null;
  target_amount: string | number | null;
  has_validation_warnings: boolean | null;
  is_published: boolean | null;
  has_note?: boolean | null;
}

interface MatrixDetailRow {
  region_id: string;
  region_name: string;
  bps_code: string | null;
  province_id: string | null;
  province_name: string | null;
  period: string;
  gross_amount: string | number | null;
  share_amount: string | number | null;
  net_amount: string | number | null;
  is_published: boolean | null;
  target_amount: string | number | null;
  upload_id: string | null;
  filename: string | null;
  imported_by: string | null;
  imported_at: string | Date | null;
  validation_findings: unknown;
  note?: string | null;
  note_updated_by?: string | null;
  note_updated_at?: string | Date | null;
}

interface ReportingNoteRow {
  note: string;
  updated_by: string;
  updated_at: string | Date;
}

interface TargetRow {
  id: string;
  region_id: string;
  region_name: string;
  region_level: number;
  province_id: string | null;
  province_name: string | null;
  period: string;
  revenue_type: string;
  target: string | number | null;
  created_by: string;
  updated_by: string;
  created_at: string | Date;
  updated_at: string | Date;
}

function asNumber(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function asOptionalString(value: string | null | undefined): string | undefined {
  return value ?? undefined;
}

function periodDate(period: string): string {
  return `${period}-01`;
}

function coverage(reported: number, expected: number): number {
  return percentOf(reported, expected) ?? 0;
}

type OverviewWindow = 'range' | 'previousRange' | 'yearToDate';
type OverviewRegion = RegionWindows<OverviewWindow>;

function toRegionMetric(metrics: RegionMetrics, expectedMonths: number): AnalyticsRegionMetric {
  return {
    regionId: metrics.regionId,
    regionCode: metrics.regionCode,
    regionName: metrics.regionName,
    provinceId: metrics.provinceId ?? undefined,
    provinceName: metrics.provinceName ?? undefined,
    actual: metrics.actual,
    grossAmount: metrics.gross,
    targetedGross: metrics.targetedGross,
    target: metrics.target,
    variance: metrics.variance,
    achievementPercentage: metrics.achievementPercentage,
    averageMonthly: metrics.averageMonthly,
    growthPercentage: metrics.growthPercentage,
    surplus: metrics.surplus,
    deficit: metrics.deficit,
    reportedMonths: metrics.reportedMonths,
    expectedMonths,
  };
}

async function fetchTrend(filter: RevenueFilter, params: AnalyticsOverviewParams): Promise<AnalyticsMonthlyTrendPoint[]> {
  const sql = new SqlParams();
  const range = [{ from: params.from, to: params.to }];
  const { rows } = await getPgPool().query<TrendRow>(
    `WITH months AS (SELECT generate_series(${sql.month(params.from)}, ${sql.month(params.to)}, INTERVAL '1 month')::date AS period),
          scoped AS (SELECT r.id FROM regions r WHERE ${regionConditionSql(sql, filter)})
     SELECT to_char(months.period, 'YYYY-MM') AS period, revenue.actual, targets.targeted_gross, targets.target, COALESCE(revenue.reported, 0) AS reported
       FROM months
       LEFT JOIN (SELECT m.period, SUM(m.${params.amountBasis}_amount) AS actual, COUNT(*)::int AS reported
                    FROM ${monthlyRevenueSql(sql, filter, range)} m JOIN scoped ON scoped.id = m.region_id GROUP BY m.period) revenue ON revenue.period = months.period
       LEFT JOIN (SELECT t.period, SUM(t.targeted_gross) AS targeted_gross, SUM(t.target) AS target
                    FROM ${monthlyTargetSql(sql, filter, range)} t JOIN scoped ON scoped.id = t.region_id GROUP BY t.period) targets ON targets.period = months.period
      ORDER BY months.period`,
    sql.values,
  );
  let sums: AnalyticsMonthlyTrendPoint['cumulative'] = { actual: null, target: null, targetedGross: null };
  const lastReported = rows.filter((row) => row.actual !== null).at(-1)?.period ?? '';
  return rows.map((row) => ({
    period: row.period,
    actual: toAmount(row.actual),
    // After the last report the sum would go on as a flat line that looks like months without revenue.
    cumulative: (sums = { actual: row.period > lastReported ? null : sumAmounts([sums.actual, row.actual]), target: sumAmounts([sums.target, row.target]), targetedGross: row.period > lastReported ? null : sumAmounts([sums.targetedGross, row.targeted_gross]) }),
    target: toAmount(row.target),
    targetedGross: toAmount(row.targeted_gross),
    variance: subtractAmounts(row.targeted_gross, row.target),
    reportedRegencies: Number(row.reported),
  }));
}

async function fetchMatrix(filter: RevenueFilter, params: AnalyticsOverviewParams): Promise<ReportingMatrix> {
  const sql = new SqlParams();
  const range = [{ from: params.from, to: params.to }];
  const { rows } = await getPgPool().query<MatrixRow>(
    `WITH months AS (SELECT generate_series(${sql.month(params.from)}, ${sql.month(params.to)}, INTERVAL '1 month')::date AS period),
          revenue AS ${monthlyRevenueSql(sql, filter, range)},
          targets AS ${monthlyTargetSql(sql, filter, range)},
          warnings AS (
            SELECT DISTINCT p.region_id, date_trunc('month', p.period)::date AS period
              FROM payments p
             WHERE p.period BETWEEN ${sql.month(params.from)} AND (${sql.month(params.to)} + INTERVAL '1 month - 1 day')
               AND jsonb_typeof(p.meta->'validationWarnings') = 'array' AND p.meta->'validationWarnings' <> '[]'::jsonb)
     SELECT r.id::text AS region_id, r.name AS region_name, r.province_id::text, r.province_name,
            to_char(months.period, 'YYYY-MM') AS period,
            revenue.${params.amountBasis}_amount AS actual,
            revenue.gross_amount, revenue.share_amount, revenue.net_amount, revenue.is_published,
            targets.target AS target_amount,
            (warnings.region_id IS NOT NULL) AS has_validation_warnings,
            (note.id IS NOT NULL) AS has_note
       FROM ${regionsSql(sql, filter)}
      CROSS JOIN months
       LEFT JOIN revenue ON revenue.region_id = r.id AND revenue.period = months.period
       LEFT JOIN targets ON targets.region_id = r.id AND targets.period = months.period
       LEFT JOIN warnings ON warnings.region_id = r.id AND warnings.period = months.period
       LEFT JOIN reporting_matrix_notes note ON note.region_id = r.id AND note.period = months.period
      ORDER BY r.place, months.period`,
    sql.values,
  );
  return buildReportingMatrix(rows, params.from, params.to);
}

function buildProvinceComparison(regions: OverviewRegion[], months: number, series: readonly RegionSeries[], windows: ComparisonWindows, basis: AnalyticsOverviewParams['amountBasis']): AnalyticsProvinceComparison[] {
  const byProvince = new Map<string, OverviewRegion[]>();
  for (const region of regions) {
    const key = region.provinceId ?? '';
    byProvince.set(key, [...(byProvince.get(key) ?? []), region]);
  }
  return [...byProvince.values()]
    .map((members): AnalyticsProvinceComparison => {
      const amountsOf = members.map((member) => member.windows.range);
      const grossAmount = sumAmounts(amountsOf.map((amounts) => amounts.gross));
      const targets = targetTotals(amountsOf);
      const [expectedReports, submittedReports] = [members.length * months, amountsOf.reduce((sum, amounts) => sum + amounts.reportedMonths, 0)];
      const actual = sumAmounts(amountsOf.map((amounts) => amounts[basis]));
      return {
        provinceId: asOptionalString(members[0].provinceId),
        provinceName: members[0].provinceName ?? 'Provinsi tidak diketahui',
        actual,
        grossAmount,
        shareAmount: sumAmounts(amountsOf.map((amounts) => amounts.share)),
        netAmount: sumAmounts(amountsOf.map((amounts) => amounts.net)),
        target: targets.target,
        variance: targets.variance,
        achievementPercentage: targets.achievementPercentage,
        comparison: compare(series.filter((region) => region.provinceId === members[0].provinceId), windows, basis),
        expectedReports,
        submittedReports,
        coveragePercentage: coverage(submittedReports, expectedReports),
      };
    })
    .sort((left, right) => left.provinceName.localeCompare(right.provinceName, 'id'));
}

export function reportingStatus(period: string, hasReport: boolean, now: Date): ReportingMatrixStatus {
  if (hasReport) return 'reported';

  const today = jakartaDate(now);
  const activePeriod = today.slice(0, 7);
  if (period > activePeriod) return 'pending';
  if (period === activePeriod) return Number(today.slice(8)) > REPORT_DUE_DAY ? 'delayed' : 'pending';
  return 'missing';
}

/** What the reporting matrix of these months would count, without its thousands of cells. */
export function countNotReported(trend: readonly Pick<AnalyticsMonthlyTrendPoint, 'period' | 'reportedRegencies'>[], regions: number, now: Date = new Date()): Pick<AnalyticsOverviewKpis, 'reportsMissing' | 'reportsDelayed' | 'reportsPending'> {
  const count = (status: ReportingMatrixStatus) =>
    trend.filter(({ period }) => reportingStatus(period, false, now) === status).reduce((sum, { reportedRegencies }) => sum + regions - reportedRegencies, 0);
  return { reportsMissing: count('missing'), reportsDelayed: count('delayed'), reportsPending: count('pending') };
}

function buildReportingMatrix(rows: MatrixRow[], from: string, to: string, now: Date = new Date()): ReportingMatrix {
  const periods = listMonths(from, to);
  const regions = new Map<string, ReportingMatrixRegion>();
  const counts: Record<ReportingMatrixStatus, number> = { reported: 0, missing: 0, delayed: 0, pending: 0 };

  for (const row of rows) {
    const region = regions.get(row.region_id) ?? {
      regionId: row.region_id,
      regionName: row.region_name,
      provinceId: asOptionalString(row.province_id),
      provinceName: asOptionalString(row.province_name),
      total: null,
      months: [],
    };
    region.total = sumAmounts([region.total, row.actual]);
    const status = reportingStatus(row.period, row.gross_amount !== null, now);
    counts[status] += 1;
    region.months.push({
      period: row.period,
      status,
      actual: toAmount(row.actual),
      target: toAmount(row.target_amount),
      grossAmount: toAmount(row.gross_amount),
      shareAmount: toAmount(row.share_amount),
      netAmount: toAmount(row.net_amount),
      hasValidationWarnings: Boolean(row.has_validation_warnings),
      isPublished: row.is_published ?? undefined,
      hasNote: Boolean(row.has_note),
    });
    regions.set(row.region_id, region);
  }

  const expected = periods.length * regions.size;
  return {
    periods,
    regions: [...regions.values()],
    summary: { expected, ...counts, coveragePercentage: coverage(counts.reported, expected) },
  };
}

function mapTarget(row: TargetRow): RevenueTarget {
  return {
    id: row.id,
    regionId: row.region_id,
    regionName: row.region_name,
    regionLevel: row.region_level,
    provinceId: asOptionalString(row.province_id),
    provinceName: asOptionalString(row.province_name),
    period: row.period,
    revenueType: row.revenue_type,
    target: asNumber(row.target),
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/** The request as the caller made it, without the limits that were added to it. */
function withoutScope<Params extends RevenueFilter>({ scope: _scope, ...params }: Params): Omit<Params, 'scope'> {
  return params;
}

async function buildOverview(params: AnalyticsOverviewParams): Promise<AnalyticsOverview> {
  const range = { from: params.from, to: params.to };
  const mode = params.comparison ?? 'yoy';
  const windows = comparisonWindows(params.period, mode);
  const yearToDate = { from: `${params.period.slice(0, 4)}-01`, to: params.period };
  const [regions, series, monthlyTrend] = await Promise.all([
    fetchRegionWindows<OverviewWindow>(params, {
      range,
      previousRange: previousRange(range),
      yearToDate,
    }),
    fetchRegionSeries(params, [windows.current, windows.previous, anomalyRange(params.period)]),
    fetchTrend(params, params),
  ]);
  const basis = params.amountBasis;
  const total = (field: AnalyticsOverviewParams['amountBasis']) => sumAmounts(regions.map((region) => region.windows.range[field]));

  const rangeMetrics = regions.map((region) => deriveMetrics(region, region.windows.range, region.windows.previousRange, basis));
  const expectedMonths = monthCount(params.from, params.to);
  const ranked = (worstFirst: boolean): AnalyticsRankedRegion[] =>
    rankRegions(rangeMetrics, params.rankingCriterion, { worstFirst, limit: TOP_REGION_LIMIT }).map((region) => ({
      ...toRegionMetric(region, expectedMonths),
      rank: region.rank,
      rankingValue: region.rankingValue,
    }));

  const largestFirst = rangeMetrics
    .map((region) => toRegionMetric(region, expectedMonths))
    .sort((left, right) => (right.grossAmount ?? -1) - (left.grossAmount ?? -1) || left.regionName.localeCompare(right.regionName, 'id'));

  const targets = targetTotals(regions.map((region) => region.windows.range));
  const yearTargets = targetTotals(regions.map((region) => region.windows.yearToDate));
  const submitted = regions.reduce((sum, region) => sum + region.windows.range.reportedMonths, 0);

  logger.debug({ period: params.period, from: params.from, to: params.to, regionCount: regions.length }, 'Analytics overview built from database');

  return {
    filters: withoutScope(params),
    kpis: {
      nationalTotal: total(basis),
      grossTotal: total('gross'),
      shareTotal: total('share'),
      netTotal: total('net'),
      momGrowth: compare(series, comparisonWindows(params.period, 'mom'), basis).percentage,
      reportingCoverage: coverage(submitted, regions.length * expectedMonths),
      reportingExpected: regions.length * expectedMonths,
      reportingSubmitted: submitted,
      ...countNotReported(monthlyTrend, regions.length),
      unpublishedRegencies: regions.filter((region) => region.windows.range.isPublished === false).length,
    },
    yearToDate: {
      ...yearToDate,
      totalActual: yearTargets.gross,
      totalTarget: yearTargets.target,
      achievementPercentage: yearTargets.achievementPercentage,
    },
    monthlyTrend,
    topRegions: ranked(false),
    bottomRegions: ranked(true),
    targetVsActual: {
      ...range,
      totalActual: targets.gross,
      totalTarget: targets.target,
      variance: targets.variance,
      achievementPercentage: targets.achievementPercentage,
      regions: largestFirst,
    },
    crossProvinceComparison: buildProvinceComparison(regions, expectedMonths, series, windows, basis),
    comparison: {
      mode,
      ...windows,
      total: compare(series, windows, basis),
      regions: series
        .map((region) => ({
          regionId: region.regionId, regionName: region.regionName, provinceId: asOptionalString(region.provinceId), provinceName: asOptionalString(region.provinceName),
          ...compare([region], windows, basis),
        }))
        .sort((left, right) => (right.current ?? -1) - (left.current ?? -1) || left.regionName.localeCompare(right.regionName, 'id')),
    },
    anomalies: series
      .flatMap((region): AnalyticsAnomaly[] => {
        const anomaly = findAnomaly(region, params.period, basis);
        return anomaly ? [{ regionId: region.regionId, regionName: region.regionName, provinceId: asOptionalString(region.provinceId), provinceName: asOptionalString(region.provinceName), ...anomaly }] : [];
      })
      .sort((left, right) => Math.abs(right.score) - Math.abs(left.score) || left.regionName.localeCompare(right.regionName, 'id')),
  };
}

export async function getOverview(params: AnalyticsOverviewParams): Promise<AnalyticsOverview> {
  return getCached<AnalyticsOverview>(
    `analytics:overview:${params.period}:${params.from}:${params.to}:${filterKey(params)}:${params.amountBasis}:${params.rankingCriterion}:${params.comparison ?? 'yoy'}`,
    () => buildOverview(params),
    { ttl: OVERVIEW_CACHE_TTL_SECONDS },
  );
}

export async function getRankings(params: AnalyticsRankingParams): Promise<AnalyticsRankingsResponse> {
  const range = { from: params.from, to: params.to };
  const regions = await fetchRegionWindows(params, { range, previous: previousRange(range) });
  const ranked = rankRegions(
    regions.map((region) => deriveMetrics(region, region.windows.range, region.windows.previous, params.amountBasis)),
    params.rankingCriterion,
  );
  const expectedMonths = monthCount(params.from, params.to);
  return {
    filters: withoutScope(params),
    rankings: ranked.slice(0, params.limit).map((region) => ({
      ...toRegionMetric(region, expectedMonths),
      rank: region.rank,
      rankingValue: region.rankingValue,
    })),
    unranked: regions.length - ranked.length,
  };
}

function buildTargetListCacheKey(params: TargetListParams): string {
  return [
    'analytics:targets',
    params.regionId ?? 'all-regions',
    params.period ?? 'all-periods',
    params.from ?? 'no-from',
    params.to ?? 'no-to',
    filterKey(params),
  ].join(':');
}

function parseValidationFindings(value: unknown): ValidationFinding[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((finding): ValidationFinding[] => {
    if (typeof finding === 'string') return [{ message: finding }];
    if (!finding || typeof finding !== 'object') return [];
    const record = finding as Record<string, unknown>;
    if (typeof record.message !== 'string') return [];
    return [{
      code: typeof record.code === 'string' ? record.code : undefined,
      severity: typeof record.severity === 'string' ? record.severity : undefined,
      message: record.message,
      column: typeof record.column === 'string' ? record.column : undefined,
      row: typeof record.row === 'number' ? record.row : undefined,
    }];
  });
}

function mapMatrixDetail(row: MatrixDetailRow, now: Date = new Date()): ReportingMatrixDetail {
  const hasReport = row.gross_amount !== null;
  const findings = parseValidationFindings(row.validation_findings);
  return {
    regionId: row.region_id,
    regionName: row.region_name,
    bpsCode: asOptionalString(row.bps_code),
    provinceId: asOptionalString(row.province_id),
    provinceName: asOptionalString(row.province_name),
    period: row.period,
    status: reportingStatus(row.period, hasReport, now),
    grossAmount: toAmount(row.gross_amount),
    shareAmount: toAmount(row.share_amount),
    netAmount: toAmount(row.net_amount),
    isPublished: row.is_published ?? undefined,
    targetAmount: toAmount(row.target_amount),
    importMetadata: row.upload_id || row.filename || row.imported_by || row.imported_at
      ? {
          uploadId: asOptionalString(row.upload_id),
          filename: asOptionalString(row.filename),
          importedBy: asOptionalString(row.imported_by),
          importedAt: row.imported_at ? new Date(row.imported_at).toISOString() : undefined,
        }
      : null,
    validationFindings: findings,
    note: row.note
      ? {
          note: row.note,
          updatedBy: row.note_updated_by ?? '',
          updatedAt: row.note_updated_at ? new Date(row.note_updated_at).toISOString() : '',
        }
      : null,
  };
}

function mapReportingNote(row: ReportingNoteRow): ReportingMatrixNote {
  return {
    note: row.note,
    updatedBy: row.updated_by,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function getReportingMatrix(params: AnalyticsOverviewParams): Promise<ReportingMatrix> {
  return getCached<ReportingMatrix>(
    `analytics:reporting-matrix:${params.from}:${params.to}:${params.amountBasis}:${filterKey(params)}`,
    () => fetchMatrix(params, params),
    { ttl: OVERVIEW_CACHE_TTL_SECONDS },
  );
}

export async function getReportingMatrixDetail(regionId: string, period: string, filter: RevenueFilter = {}): Promise<ReportingMatrixDetail> {
  const ofTypes = (column: string) => `($3::text[] IS NULL OR ${column} = ANY($3))`;
  const { rows } = await getPgPool().query<MatrixDetailRow>(
    `SELECT r.id::text AS region_id, r.name AS region_name, r.code_bps AS bps_code,
            p.id::text AS province_id, p.name AS province_name, $2::text AS period,
            revenue.gross_amount, revenue.share_amount, revenue.net_amount, revenue.is_published,
            (SELECT SUM(t.target) FROM revenue_targets t WHERE t.region_id = r.id AND t.period = month.period AND ${ofTypes('t.revenue_type')}) AS target_amount,
            latest.upload_id::text AS upload_id, u.filename,
            user_display_name(COALESCE(u.created_by, latest.meta->>'importedBy')) AS imported_by,
            COALESCE(u.created_at, latest.updated_at) AS imported_at,
            findings.findings AS validation_findings,
            note.note, user_display_name(note.updated_by) AS note_updated_by, note.updated_at AS note_updated_at
       FROM regions r
      CROSS JOIN (SELECT ($2 || '-01')::date AS period) month
       LEFT JOIN regions p ON p.id = r.parent_id
       LEFT JOIN reporting_matrix_notes note ON note.region_id = r.id AND note.period = month.period
       LEFT JOIN LATERAL (
         SELECT SUM(m.gross_amount) AS gross_amount, SUM(m.share_amount) AS share_amount, SUM(m.net_amount) AS net_amount,
                BOOL_AND(m.is_published) AS is_published
           FROM mv_payments_with_cut m WHERE m.region_id = r.id AND m.period = month.period AND ${ofTypes('m.revenue_type')}
       ) revenue ON TRUE
       LEFT JOIN LATERAL (
         SELECT pay.upload_id, pay.meta, pay.updated_at
           FROM payments pay
          WHERE pay.region_id = r.id AND date_trunc('month', pay.period)::date = month.period AND ${ofTypes('pay.revenue_type')}
          ORDER BY pay.updated_at DESC LIMIT 1
       ) latest ON TRUE
       LEFT JOIN uploads u ON u.id = latest.upload_id
       LEFT JOIN LATERAL (
         -- Only this region's own row, not every finding in the file.
         SELECT jsonb_agg(jsonb_build_object('severity', f.severity, 'code', f.code, 'column', f.column_name,
                                             'message', f.message, 'row', s.row_number) ORDER BY s.row_number, f.id) AS findings
           FROM staged_upload_rows s
           JOIN upload_validation_findings f ON f.staged_row_id = s.id AND f.revision = s.revision
          WHERE s.upload_id = latest.upload_id AND s.region_id = r.id AND s.period = month.period AND NOT s.excluded AND ${ofTypes('s.revenue_type')}
       ) findings ON TRUE
      WHERE r.id = $1::uuid AND r.level = 2`,
    [regionId, period, filter.revenueTypes?.length ? filter.revenueTypes : null],
  );

  if (rows.length === 0) {
    throw new AppError('Wilayah tidak ditemukan', 404);
  }
  return mapMatrixDetail(rows[0]);
}

function reportingNoteResourceId(regionId: string, period: string): string {
  return `${regionId}:${period}`;
}

/**
 * Create or replace the note for one reporting-matrix cell. Region-scope
 * enforcement (`assertRegionsInScope`) is applied by the controller before this
 * call. No period-lock check: notes explain locked or missing data.
 */
export async function upsertReportingNote(
  regionId: string,
  period: string,
  note: string,
  userId: string,
  audit: ReportingNoteAuditContext,
): Promise<ReportingMatrixNote> {
  const result = await getPgPool().query<ReportingNoteRow>(
    `
      INSERT INTO reporting_matrix_notes (region_id, period, note, created_by, updated_by)
      SELECT $1::uuid, $2::date, $3::text, $4::text, $4::text
      FROM regions
      WHERE id = $1::uuid AND level = 2
      ON CONFLICT (region_id, period)
      DO UPDATE SET
        note = EXCLUDED.note,
        updated_by = EXCLUDED.updated_by,
        updated_at = NOW()
      RETURNING note, user_display_name(updated_by) AS updated_by, updated_at
    `,
    [regionId, periodDate(period), note, userId],
  );

  if (result.rows.length === 0) {
    throw new AppError('Wilayah tidak ditemukan', 404);
  }

  await invalidateCaches();
  await logAudit({
    event: 'reporting_note',
    action: 'upsert',
    endpoint: audit.endpoint,
    method: audit.method,
    user_id: userId,
    resource: 'reporting_matrix_note',
    resource_id: reportingNoteResourceId(regionId, period),
    status_code: 200,
    ip_address: audit.ipAddress,
    user_agent: audit.userAgent,
    details: { note },
  });
  return mapReportingNote(result.rows[0]);
}

/** Delete the note for one reporting-matrix cell; 404 when no note exists. */
export async function deleteReportingNote(
  regionId: string,
  period: string,
  userId: string,
  audit: ReportingNoteAuditContext,
): Promise<void> {
  const result = await getPgPool().query<{ note: string }>(
    `
      DELETE FROM reporting_matrix_notes
      WHERE region_id = $1::uuid AND period = $2::date
      RETURNING note
    `,
    [regionId, periodDate(period)],
  );

  if (result.rows.length === 0) {
    throw new AppError('Catatan tidak ditemukan', 404);
  }

  await invalidateCaches();
  await logAudit({
    event: 'reporting_note',
    action: 'delete',
    endpoint: audit.endpoint,
    method: audit.method,
    user_id: userId,
    resource: 'reporting_matrix_note',
    resource_id: reportingNoteResourceId(regionId, period),
    status_code: 204,
    ip_address: audit.ipAddress,
    user_agent: audit.userAgent,
    details: { note: result.rows[0].note },
  });
}

/** `former`: the target it replaces, or null. Typed targets are public at once, so the audit trail tells both. */
export async function registerTarget(input: RevenueTargetInput, actor: ScopeActor): Promise<{ target: RevenueTarget; former: number | null }> {
  const userId = actor.id;
  // Region scope (Step 5.3): scoped operators only for their regions; admin/unscoped unrestricted.
  await assertRegionsInScope(actor, [input.regionId]);
  // 409 with the Indonesian lock message before the revenue_targets trigger fires.
  await assertFiscalPeriodUnlocked(input.period);
  const pool = getPgPool();
  const result = await pool.query<TargetRow & { former: string | null }>(
    `
      WITH former AS (
        SELECT target FROM revenue_targets WHERE region_id = $1::uuid AND period = $2::date AND revenue_type = $5::text FOR UPDATE
      ), upserted AS (
        INSERT INTO revenue_targets (region_id, period, target, created_by, updated_by, revenue_type)
        SELECT $1::uuid, $2::date, $3::numeric, $4::text, $4::text, $5::text
        FROM regions
        WHERE id = $1::uuid AND level = 2
        ON CONFLICT (region_id, period, revenue_type)
        DO UPDATE SET
          target = EXCLUDED.target,
          upload_id = NULL,
          published_target = NULL,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
        RETURNING *
      )
      SELECT
        t.id::text AS id,
        t.region_id::text AS region_id,
        r.name AS region_name,
        r.level AS region_level,
        p.id::text AS province_id,
        p.name AS province_name,
        to_char(t.period, 'YYYY-MM') AS period,
        t.revenue_type,
        t.target,
        (SELECT target FROM former) AS former,
        user_display_name(t.created_by) AS created_by,
        user_display_name(t.updated_by) AS updated_by,
        t.created_at,
        t.updated_at
      FROM upserted t
      JOIN regions r ON r.id = t.region_id
      LEFT JOIN regions p ON p.id = r.parent_id
    `,
    [input.regionId, periodDate(input.period), input.target, userId, input.revenueType],
  );

  if (result.rows.length === 0) {
    throw new AppError('Wilayah tidak ditemukan', 404);
  }

  await refreshTargets();
  const target = mapTarget(result.rows[0]);
  logger.info(
    { regionId: target.regionId, period: target.period, userId, target: target.target },
    'Revenue target registered',
  );
  return { target, former: result.rows[0].former === null ? null : asNumber(result.rows[0].former) };
}

export async function listTargets(params: TargetListParams): Promise<RevenueTarget[]> {
  const cacheKey = buildTargetListCacheKey(params);

  return getCached<RevenueTarget[]>(
    cacheKey,
    async () => {
      const pool = getPgPool();
      const values: unknown[] = [];
      const conditions: string[] = [];

      if (params.regionId) {
        values.push(params.regionId);
        conditions.push(`t.region_id = $${values.length}::uuid`);
      }
      if (params.period) {
        values.push(periodDate(params.period));
        conditions.push(`t.period = $${values.length}::date`);
      }
      if (params.from) {
        values.push(periodDate(params.from));
        conditions.push(`t.period >= $${values.length}::date`);
      }
      if (params.to) {
        values.push(periodDate(params.to));
        conditions.push(`t.period <= $${values.length}::date`);
      }
      if (params.provinceIds.length > 0) {
        values.push(params.provinceIds);
        conditions.push(`r.parent_id = ANY($${values.length}::uuid[])`);
      }
      if (params.scope) {
        values.push(params.scope);
        conditions.push(`t.region_id = ANY($${values.length}::uuid[])`);
      }
      if (params.revenueTypes.length > 0) {
        values.push(params.revenueTypes);
        conditions.push(`t.revenue_type = ANY($${values.length}::text[])`);
      }

      values.push(TARGET_LIST_LIMIT);
      const limitParameter = values.length;
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      const result = await pool.query<TargetRow>(
        `
          SELECT
            t.id::text AS id,
            t.region_id::text AS region_id,
            r.name AS region_name,
            r.level AS region_level,
            p.id::text AS province_id,
            p.name AS province_name,
            to_char(t.period, 'YYYY-MM') AS period,
            t.revenue_type,
            t.target,
            user_display_name(t.created_by) AS created_by,
            user_display_name(t.updated_by) AS updated_by,
            t.created_at,
            t.updated_at
          FROM revenue_targets t
          JOIN regions r ON r.id = t.region_id
          LEFT JOIN regions p ON p.id = r.parent_id
          ${where}
          ORDER BY t.period DESC, p.name NULLS LAST, r.name ASC, t.revenue_type
          LIMIT $${limitParameter}::int
        `,
        values,
      );

      return result.rows.map(mapTarget);
    },
    { ttl: TARGET_LIST_CACHE_TTL_SECONDS },
  );
}

export const analyticsService = {
  getOverview,
  getRankings,
  getReportingMatrix,
  getReportingMatrixDetail,
  upsertReportingNote,
  deleteReportingNote,
  registerTarget,
  listTargets,
};
