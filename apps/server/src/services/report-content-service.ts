import { getPgPool } from '../db/postgres';
import { loadReportData, type ReportData, type ReportQuery } from '../reports/report-data';
import { layoutOfTemplate, layoutOfType, type ReportLayout } from '../reports/report-layout';
import { loadReportMap } from '../reports/report-map';
import { groupMissing } from '../reports/report-sections';
import { AppError } from '../utils/app-error';
import { parseReportBranding } from '../validators/report';

import { hasDemoData } from './freshness-service';
import { getReportTemplate } from './report-template-service';
import { assertRequestedRegions, getScopeOfRequester } from './scope-service';
import { readPurposeToken, signPurposeToken } from './session-service';

import type { FinishedReport } from './report-delivery-service';
import type { PrintableReport } from '../types/printable-report';
import type { ReportType } from '../types/report';
import type { AmountBasis, RankingCriterion } from '../types/revenue';
import type { UserScope } from '../types/scope';

/** What is in a report: whose figures, in which layout. The same for every way it is written. */

export interface ReportRow extends FinishedReport {
  format: 'pdf' | 'excel';
  region_ids: string[];
  province_ids: string[];
  revenue_types: string[];
  ranking_criterion: RankingCriterion;
  amount_basis: AmountBasis;
  report_type: ReportType;
  branding: unknown;
  template_id: string | null;
}

export const REPORT_COLUMNS = `id::text, requested_by, schedule_id::text, COALESCE(period_from, period) AS from, COALESCE(period_to, period) AS to, format, region_ids, province_ids,
               revenue_types, ranking_criterion, amount_basis, report_type, branding, template_id::text`;

/** No region at all was chosen: everything the requester may see. */
const chosen = (ids: string[]) => (ids.length > 0 ? ids : undefined);

export async function loadReportContent(row: ReportRow): Promise<{ data: ReportData; layout: ReportLayout }> {
  // Judged now, not when the report was asked for: regions and roles change.
  const scope = await getScopeOfRequester(row.requested_by);
  const query: ReportQuery = {
    from: row.from, to: row.to, regionIds: chosen(row.region_ids), provinceIds: chosen(row.province_ids), revenueTypes: row.revenue_types,
    amountBasis: row.amount_basis, rankingCriterion: row.ranking_criterion,
  };
  assertRequestedRegions(scope, [...(query.regionIds ?? []), ...(query.provinceIds ?? [])]);
  const [data, layout, demo] = await Promise.all([
    loadReportData({ ...query, ...(scope.unrestricted ? {} : { scope: scope.regionIds }) }),
    row.template_id ? getReportTemplate(row.template_id).then((template) => layoutOfTemplate(template)) : layoutOfType(row.report_type, parseReportBranding(row.branding)),
    hasDemoData(),
  ]);
  // A report leaves the app, and with it the notice that the figures are invented.
  return { data, layout: demo ? { ...layout, title: `Data contoh: ${layout.title}` } : layout };
}

async function printable({ query, missing, ...data }: ReportData, layout: ReportLayout): Promise<PrintableReport> {
  const { from, to, amountBasis, rankingCriterion } = query;
  return {
    ...data, missing: groupMissing(missing), received: data.expected - missing.length, layout, query: { from, to, amountBasis, rankingCriterion, limited: query.scope !== undefined }, madeAt: new Date().toISOString(),
    map: layout.sections.some((section) => section.kind === 'map') ? await loadReportMap(data) : null,
  };
}

const PRINT = 'print';
/** Lets the print page read one report while it is being made. */
export const signPrintToken = (reportId: string): string => signPurposeToken(PRINT, reportId, 120);

/** The same answer for a wrong token, an old one, and a report that is not being made at this moment. */
export async function getPrintableReport(token: string): Promise<PrintableReport> {
  const claim = readPurposeToken(PRINT, token);
  const { rows } = claim
    ? await getPgPool().query<ReportRow>(`SELECT ${REPORT_COLUMNS} FROM report_jobs WHERE id = $1 AND status = 'processing'`, [claim.subject])
    : { rows: [] };
  if (!rows[0]) throw new AppError('Laporan tidak ditemukan', 404);
  const { data, layout } = await loadReportContent(rows[0]);
  return printable(data, layout);
}

/** One month of real figures, for the preview of a template. */
export async function getPreviewData(period: string, scope: UserScope): Promise<PrintableReport> {
  const data = await loadReportData({ from: period, to: period, amountBasis: 'gross', rankingCriterion: 'total', ...(scope.unrestricted ? {} : { scope: scope.regionIds }) });
  return printable(data, layoutOfType('full'));
}
