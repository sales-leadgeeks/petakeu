import { AppError } from '../utils/app-error';

import { getUserScope } from './scope-service';
import { UploadParseError } from './upload-file';
import {
  loadValidationContext,
  repeatedSheets,
  validateUploadRows,
  type ParsedUploadRow,
  type UploadValidationContext,
  type ValidatedUploadRow,
} from './upload-validation';

import type { PoolClient } from 'pg';
import type { Role } from '../middleware/auth';
import type { UploadNotice } from './upload-layout';

/**
 * Staged rows are always written as a complete, validated set. Whether one row
 * is valid depends on the others in the file and on what has been stored since,
 * so every edit and every confirmation validates the whole upload again.
 */

const RECORD_COLUMNS = `
  id uuid, row_number int, raw_values jsonb, input jsonb, excluded boolean, unchanged boolean,
  province_raw text, region_raw text, code_bps_raw text, source_raw text,
  region_id uuid, region_level smallint, region_code text, region_name text, province_region_id uuid,
  period text, revenue_type text, fiscal_rule_id uuid,
  gross_amount numeric, share_amount numeric, net_amount numeric, target_amount numeric,
  status text, findings jsonb`;
const countFindings = (severity: string) =>
  `jsonb_array_length(jsonb_path_query_array(findings, '$[*] ? (@.severity == "${severity}")'))`;
/** Columns written from a record, with the expression over `incoming` that produces each one. */
const DATA: ReadonlyArray<readonly [column: string, expression: string]> = [
  ...[
    'raw_values', 'input', 'excluded', 'unchanged', 'province_raw', 'region_raw', 'code_bps_raw', 'source_raw',
    'region_id', 'region_level', 'region_code', 'region_name', 'province_region_id', 'revenue_type', 'fiscal_rule_id',
    'gross_amount', 'share_amount', 'net_amount', 'target_amount', 'status',
  ].map((column) => [column, column] as const),
  ['period', "(period || '-01')::date"],
  ['error_count', countFindings('error')],
  ['warning_count', countFindings('warning')],
];
/** Those that another look at the rows can change. */
const CHECKED = DATA.filter(([column]) => column !== 'raw_values');
const INSERT_FINDINGS = `
  INSERT INTO upload_validation_findings(upload_id, staged_row_id, revision, severity, code, column_name, message, details, created_by)
  SELECT $1, saved.id, saved.revision, f->>'severity', f->>'code', f->>'column', f->>'message', COALESCE(f->'details', '{}'::jsonb), $3
    FROM incoming JOIN saved USING (row_number), jsonb_array_elements(incoming.findings) AS f`;

/**
 * How many rows go to the database at once. PostgreSQL needs many times the size
 * of such a list to take it apart: a whole file of 59,000 rows in one took all
 * the memory it may use, and the database with it.
 */
const ROWS_AT_ONCE = 1000;

async function inParts(client: PoolClient, sql: string, uploadId: string, records: ReadonlyArray<Record<string, unknown>>, actorId: string | null): Promise<void> {
  for (let start = 0; start < records.length; start += ROWS_AT_ONCE) {
    await client.query(sql, [uploadId, JSON.stringify(records.slice(start, start + ROWS_AT_ONCE)), actorId]);
  }
}

interface StagedRecord {
  id: string | null;
  row: ValidatedUploadRow;
  excluded: boolean;
}

function toRecord({ id, row, excluded }: StagedRecord): Record<string, unknown> {
  // An excluded row is not going to be saved, so nothing about it needs fixing.
  const findings = excluded ? [] : row.findings;
  return {
    id,
    row_number: row.input.rowNumber,
    raw_values: row.input.rawValues,
    input: { ...row.input, rawValues: undefined },
    excluded,
    unchanged: row.unchanged,
    province_raw: row.input.provinceRaw || null,
    region_raw: row.input.regionRaw || null,
    code_bps_raw: row.input.codeBpsRaw || null,
    source_raw: row.source || null,
    region_id: row.regionId,
    region_level: row.regionLevel,
    region_code: row.regionCode,
    region_name: row.regionName,
    province_region_id: row.provinceRegionId,
    period: row.period,
    revenue_type: row.revenueType,
    fiscal_rule_id: row.fiscalRuleId,
    gross_amount: row.grossAmount,
    share_amount: row.shareAmount,
    net_amount: row.netAmount,
    target_amount: row.targetAmount,
    status: findings.some((finding) => finding.severity === 'error') ? 'invalid' : 'valid',
    findings,
  };
}

/**
 * What the uploader may work on. It decides what the findings may say, whoever
 * edits the rows: the uploader reads them all.
 */
async function contextFor(client: PoolClient, uploadId: string, inputs: readonly ParsedUploadRow[]): Promise<UploadValidationContext> {
  const { rows } = await client.query<{ created_by: string | null; role: Role | null }>(
    'SELECT u.created_by, a.role FROM uploads u LEFT JOIN users a ON a.id::text = u.created_by WHERE u.id = $1', [uploadId],
  );
  const { created_by: uploader, role } = rows[0] ?? {};
  const scope = uploader ? await getUserScope({ id: uploader, role: role ?? 'operator' }, client) : null;
  return { ...(await loadValidationContext(client, inputs)), scope: scope && !scope.unrestricted ? new Set(scope.regionIds) : null };
}

/** First staging of a freshly read file. */
export async function stageRows(client: PoolClient, uploadId: string, inputs: readonly ParsedUploadRow[]): Promise<void> {
  const context = await contextFor(client, uploadId, inputs);
  const checked = validateUploadRows(context, inputs);
  const leftOut: ValidatedUploadRow[] = checked.filter((row) => row.outsideScope);
  const notices: UploadNotice[] = [];
  if (leftOut.length > 0) {
    if (leftOut.length === checked.length) throw new UploadParseError('Berkas ini hanya memuat wilayah yang tidak boleh Anda unggah. Minta admin memeriksa cakupan wilayah akun Anda.');
    const names = [...new Set(leftOut.map((row) => row.regionName))];
    notices.push({
      code: 'outside_scope', column: 'region',
      message: `${leftOut.length} baris tentang wilayah yang tidak boleh Anda unggah diabaikan: ${names.slice(0, 5).join(', ')}${names.length > 5 ? `, dan ${names.length - 5} lainnya` : ''}`,
    });
  }
  const without = (rows: readonly ValidatedUploadRow[]) => {
    const gone = new Set(rows.map((row) => row.input.rowNumber));
    return inputs.filter((input) => !gone.has(input.rowNumber));
  };
  const own = leftOut.length > 0 ? validateUploadRows(context, without(leftOut)) : checked;
  for (const [sheet, amounts] of repeatedSheets(own)) {
    leftOut.push(...own.filter((row) => row.input.sheet === sheet));
    notices.push({ code: 'sheet_repeats', column: 'region', message: `Lembar "${sheet}" hanya mengulang ${amounts} angka dari lembar lain atau jumlahnya, sehingga barisnya diabaikan` });
  }
  // Left out, rows no longer count against the others.
  const kept = leftOut.length === 0 ? own : validateUploadRows(context, without(leftOut).map((input) => ({ ...input, notices: [...(input.notices ?? []), ...notices] })));
  const rows = [...kept.map((row) => ({ row, excluded: false })), ...leftOut.map((row) => ({ row, excluded: true }))];
  await inParts(
    client,
    `WITH incoming AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(${RECORD_COLUMNS})),
          saved AS (
            INSERT INTO staged_upload_rows(upload_id, row_number, ${DATA.map(([column]) => column).join(', ')})
            SELECT $1, row_number, ${DATA.map(([, expression]) => expression).join(', ')} FROM incoming
            RETURNING id, row_number, revision)
     ${INSERT_FINDINGS}`,
    uploadId, rows.map(({ row, excluded }) => toRecord({ id: null, row, excluded })), null,
  );
  await updateUploadTotals(client, uploadId);
}

export interface RowChange {
  rowId: string;
  /** Replaces parts of what was read from the file. */
  input?: Partial<ParsedUploadRow>;
  excluded?: boolean;
}

interface StoredRow extends Record<string, unknown> {
  id: string;
  row_number: number;
  input: Omit<ParsedUploadRow, 'rawValues'> | null;
  excluded: boolean;
  unchanged: boolean;
  findings: Array<{ severity: string; code: string; message: string }>;
}

function storedInput(row: StoredRow): ParsedUploadRow {
  // Migration 021 closed the uploads that were waiting without it.
  if (!row.input) throw new AppError('Berkas ini diperiksa dengan versi lama. Batalkan, lalu unggah lagi.', 409);
  // What the file says never changes and is not looked at again; a large file has a lot of it.
  return { ...row.input, rawValues: {} };
}

function signature(record: Record<string, unknown>, findings: ReadonlyArray<{ severity: string; code: string; message: string }>): string {
  const amount = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return JSON.stringify([
    record.excluded, record.unchanged, record.region_id, record.period, record.revenue_type, record.source_raw, record.fiscal_rule_id,
    amount(record.gross_amount), amount(record.share_amount), amount(record.net_amount), amount(record.target_amount),
    findings.map((finding) => [finding.severity, finding.code, finding.message]).sort(),
  ]);
}

/**
 * Validates the upload against the current state of the database, with an
 * optional change to one row. Rows whose outcome differs get a new revision.
 * Returns the ids of those rows.
 */
export async function revalidateRows(client: PoolClient, uploadId: string, actorId: string, change?: RowChange): Promise<string[]> {
  const { rows: stored } = await client.query<StoredRow>(
    `SELECT s.id::text, s.row_number, s.input, s.excluded, s.unchanged,
            s.province_raw, s.region_raw, s.code_bps_raw, s.source_raw, s.region_id::text,
            to_char(s.period, 'YYYY-MM') AS period, s.revenue_type, s.fiscal_rule_id::text,
            s.gross_amount, s.share_amount, s.net_amount, s.target_amount,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('severity', f.severity, 'code', f.code, 'message', f.message))
                        FROM upload_validation_findings f WHERE f.staged_row_id = s.id AND f.revision = s.revision), '[]'::jsonb) AS findings
       FROM staged_upload_rows s WHERE s.upload_id = $1 ORDER BY s.row_number FOR UPDATE OF s`,
    [uploadId],
  );
  const rows = stored.map((row) => {
    const changed = change?.rowId === row.id ? change : undefined;
    return {
      stored: row,
      edited: Boolean(changed?.input),
      excluded: changed?.excluded ?? row.excluded,
      input: { ...storedInput(row), ...changed?.input },
    };
  });
  const active = rows.filter((row) => !row.excluded);
  const context = await contextFor(client, uploadId, rows.map((row) => row.input));
  const validated = new Map(validateUploadRows(context, active.map((row) => row.input)).map((row) => [row.input.rowNumber, row]));
  for (const row of rows.filter((item) => item.excluded)) {
    validated.set(row.input.rowNumber, validateUploadRows(context, [row.input])[0]);
  }

  const changedRecords = rows.flatMap(({ stored: before, excluded, edited, input }) => {
    const record = toRecord({ id: before.id, row: validated.get(input.rowNumber)!, excluded });
    const same = !edited && signature(before, before.findings) === signature(record, record.findings as StoredRow['findings']);
    return same ? [] : [record];
  });
  if (changedRecords.length === 0) return [];

  await inParts(
    client,
    `WITH incoming AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(${RECORD_COLUMNS})),
          computed AS (SELECT id AS row_id, ${CHECKED.map(([column, expression]) => `${expression} AS ${column}`).join(', ')} FROM incoming),
          saved AS (
            UPDATE staged_upload_rows s
               SET ${CHECKED.map(([column]) => `${column} = computed.${column}`).join(', ')},
                   revision = s.revision + 1, updated_at = NOW()
              FROM computed WHERE s.id = computed.row_id AND s.upload_id = $1
            RETURNING s.id, s.row_number, s.revision)
     ${INSERT_FINDINGS}`,
    uploadId, changedRecords, actorId,
  );
  await updateUploadTotals(client, uploadId);
  return changedRecords.map((record) => String(record.id));
}

/** Keeps the counters and summary shown in lists in line with the rows. */
async function updateUploadTotals(client: PoolClient, uploadId: string): Promise<void> {
  await client.query(
    `UPDATE uploads u SET
        row_count = totals.rows, valid_row_count = totals.valid, error_count = totals.errors, warning_count = totals.warnings,
        errors = COALESCE((
          SELECT jsonb_agg(jsonb_build_object('id', f.id, 'row', s.row_number, 'column', f.column_name, 'code', f.code,
                                              'severity', f.severity, 'message', f.message, 'details', f.details) ORDER BY s.row_number, f.severity)
            FROM staged_upload_rows s JOIN upload_validation_findings f ON f.staged_row_id = s.id AND f.revision = s.revision
           WHERE s.upload_id = $1 AND NOT s.excluded), '[]'::jsonb),
        summary = jsonb_build_object(
          'totalRows', totals.rows, 'validRows', totals.valid, 'excludedRows', totals.excluded, 'unchangedRows', totals.unchanged,
          'totalAmount', totals.amount, 'errorCount', totals.errors, 'warningCount', totals.warnings,
          'periodRange', jsonb_strip_nulls(jsonb_build_object('from', totals.first_period, 'to', totals.last_period))),
        updated_at = NOW()
       FROM (
         SELECT COUNT(*) FILTER (WHERE NOT excluded)::int AS rows,
                COUNT(*) FILTER (WHERE NOT excluded AND status = 'valid')::int AS valid,
                COUNT(*) FILTER (WHERE excluded)::int AS excluded,
                COUNT(*) FILTER (WHERE NOT excluded AND unchanged)::int AS unchanged,
                COALESCE(SUM(error_count) FILTER (WHERE NOT excluded), 0)::int AS errors,
                COALESCE(SUM(warning_count) FILTER (WHERE NOT excluded), 0)::int AS warnings,
                COALESCE(SUM(gross_amount) FILTER (WHERE NOT excluded AND status = 'valid'), 0) AS amount,
                to_char(MIN(period) FILTER (WHERE NOT excluded AND status = 'valid'), 'YYYY-MM') AS first_period,
                to_char(MAX(period) FILTER (WHERE NOT excluded AND status = 'valid'), 'YYYY-MM') AS last_period
           FROM staged_upload_rows WHERE upload_id = $1) totals
      WHERE u.id = $1`,
    [uploadId],
  );
}
