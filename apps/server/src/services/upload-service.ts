import { createHash, randomUUID } from 'node:crypto';

import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { MAX_REQUEUES, VANISHED, getQueue, isOnItsWay, putInQueue } from '../jobs/queues';
import { enqueueAlertEvaluation } from '../jobs/alert-evaluation-queue';
import { AppError } from '../utils/app-error';
import { isUnavailable } from '../utils/unavailable';
import { logger } from '../utils/logger';
import { dbPeriod, dbTimestamp } from '../utils/db-period';
import { uploadsTotal } from '../utils/metrics';
import { addMonths, currentPeriod, listMonths } from '../utils/period';

import { HISTORY_MONTHS } from './defisitwatch-service';
import { revalidateRows } from './staged-rows';
import { deleteUploadObject, readUploadObject, storeUploadObject } from './storage-service';
import { UPLOAD_SYSTEM_FAILURE, failUpload } from './upload-failure';
import { LEGACY_XLS_MESSAGE, UNKNOWN_FILE_MESSAGE, detectUploadKind } from './upload-file';
import { normalizeAlias, type ParsedUploadRow } from './upload-validation';
import { refreshRevenue } from './revenue-read-model';
import { findLockedPeriods } from './approval-service';
import { lockSavedFigures } from './save-lock';
import {
  assertRegionsInScope,
  getUserScope,
  isUploadVisible,
  REGION_SCOPE_CODE,
  scopeFilterSql,
} from './scope-service';

import type { PoolClient } from 'pg';
import type { ApprovalStatus, ScopeActor } from '../types/approval';
import type { UserScope } from '../types/scope';
import type {
  ConfirmUploadInput,
  RegionAlias,
  RegionAliasInput,
  StagedRowPatch,
  StagedUploadRow,
  UploadErrorDetail,
  UploadRecord,
  UploadRequest,
  UploadResult,
} from '../types/upload';

const MAX_UPLOAD_SIZE = 10 * 1024 * 1024;
/** Rows can be edited and confirmed in these states only. */
const REVIEWABLE = ['awaiting_confirmation', 'parsed'];

/** Judged by content: the name and declared type come from the sender and prove nothing. */
function validateUpload(request: UploadRequest): void {
  if (request.size > MAX_UPLOAD_SIZE) {
    throw new AppError('Ukuran file melebihi 10 MB', 400);
  }
  const kind = detectUploadKind(request.buffer);
  if (kind === 'xls') throw new AppError(LEGACY_XLS_MESSAGE, 400);
  if (kind === 'unknown') throw new AppError(UNKNOWN_FILE_MESSAGE, 400);
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch (_error) {
    return fallback;
  }
}

function rowToRecord(row: Record<string, unknown>): UploadRecord {
  return {
    uploadId: String(row.id),
    filename: String(row.filename),
    mimetype: String(row.mimetype),
    size: Number(row.size_bytes ?? 0),
    status: row.status as UploadRecord['status'],
    hash: String(row.hash),
    errorCount: Number(row.error_count ?? 0),
    errors: parseJson<UploadErrorDetail[]>(row.errors, []),
    summary: parseJson<UploadRecord['summary']>(row.summary, undefined),
    createdAt: dbTimestamp(row.created_at),
    updatedAt: dbTimestamp(row.updated_at),
    createdBy: (row.created_by as string | null) ?? null,
    createdByName: (row.created_by_name as string | null) ?? null,
    confirmedBy: (row.confirmed_by as string | null) ?? null,
    confirmedAt: (row.confirmed_at as string | null) ?? null,
    cancelledBy: (row.cancelled_by as string | null) ?? null,
    cancelledAt: (row.cancelled_at as string | null) ?? null,
    committedAt: (row.committed_at as string | null) ?? null,
    rowCount: Number(row.row_count ?? 0),
    validRowCount: Number(row.valid_row_count ?? 0),
    warningCount: Number(row.warning_count ?? 0),
    ...('approval_workflow_id' in row
      ? {
          approval: row.approval_workflow_id
            ? { workflowId: String(row.approval_workflow_id), status: row.approval_status as ApprovalStatus }
            : null,
        }
      : {}),
  };
}

/** Uploads plus their approval workflow (one per upload, `approval_workflows.upload_id` is unique). */
const UPLOAD_WITH_APPROVAL_SELECT = `
  SELECT u.*, user_display_name(u.created_by) AS created_by_name, w.id::text AS approval_workflow_id, w.status AS approval_status
    FROM uploads u
    LEFT JOIN approval_workflows w ON w.upload_id = u.id`;

/** The list shows counts; a large file can have megabytes of findings. */
const UPLOAD_LIST_SELECT = UPLOAD_WITH_APPROVAL_SELECT.replace('u.*,', "u.*, jsonb_path_query_array(u.errors, '$[0 to 9]') AS errors,");

function rowToStaged(row: Record<string, unknown>, findings: UploadErrorDetail[] = []): StagedUploadRow {
  return {
    id: String(row.id),
    rowId: String(row.id),
    uploadId: String(row.upload_id),
    rowNumber: Number(row.row_number),
    revision: Number(row.revision),
    rawValues: parseJson<Record<string, unknown>>(row.raw_values, {}),
    provinceRaw: (row.province_raw as string | null) ?? null,
    province: (row.province_raw as string | null) ?? null,
    regionRaw: (row.region_raw as string | null) ?? null,
    regionInFile: (row.region_in_file as string | null) || null,
    codeBpsRaw: (row.code_bps_raw as string | null) ?? null,
    sourceRaw: (row.source_raw as string | null) ?? null,
    source: (row.source_raw as string | null) ?? null,
    revenueType: (row.revenue_type as string | null) ?? null,
    revenueTypeRaw: (row.revenue_type_raw as string | null) || null,
    location: (row.location as string | null) ?? null,
    excluded: Boolean(row.excluded),
    unchanged: Boolean(row.unchanged),
    regionId: (row.region_id as string | null) ?? null,
    regionLevel: row.region_level === null ? null : Number(row.region_level),
    regionCode: (row.region_code as string | null) ?? null,
    regionName: (row.region_name as string | null) ?? null,
    provinceRegionId: (row.province_region_id as string | null) ?? null,
    period: dbPeriod(row.period),
    grossAmount: row.gross_amount === null ? null : Number(row.gross_amount),
    shareAmount: row.share_amount === null ? null : Number(row.share_amount),
    netAmount: row.net_amount === null ? null : Number(row.net_amount),
    targetAmount: row.target_amount === null ? null : Number(row.target_amount),
    status: row.status as StagedUploadRow['status'],
    errorCount: Number(row.error_count ?? 0),
    warningCount: Number(row.warning_count ?? 0),
    findings,
    createdAt: dbTimestamp(row.created_at),
    updatedAt: dbTimestamp(row.updated_at),
  };
}

/** Asks a worker to read the file. When Redis is away, `requeueLostUploads` does it later. */
export async function queueUpload(uploadId: string): Promise<void> {
  try {
    await putInQueue(getQueue('uploads'), 'process-upload', uploadId, { uploadId });
  } catch (err) {
    logger.error({ err, uploadId }, '[uploads] Queue unavailable; the file will be queued later');
  }
}

/** Puts back files that wait in the database but not in the queue. */
export async function requeueLostUploads(): Promise<number> {
  const { rows } = await getPgPool().query<{ id: string; requeues: number }>(
    `SELECT id::text, requeues FROM uploads WHERE status IN ('queued', 'processing', 'parsing') AND updated_at < NOW() - INTERVAL '5 minutes' ORDER BY updated_at LIMIT 200`,
  );
  let lost = 0;
  for (const { id, requeues } of rows) {
    if (requeues >= MAX_REQUEUES && !(await isOnItsWay(getQueue('uploads'), id))) {
      await inTransaction((client) => failUpload(client, id, UPLOAD_SYSTEM_FAILURE, VANISHED));
    } else if (await putInQueue(getQueue('uploads'), 'process-upload', id, { uploadId: id })) {
      await getPgPool().query('UPDATE uploads SET requeues = requeues + 1 WHERE id = $1', [id]);
      lost += 1;
    }
  }
  if (lost > 0) logger.warn({ lost }, '[uploads] Lost uploads queued again');
  return lost;
}

/** Files that were cancelled or could not be read: nothing was saved from them, and after a month nobody comes back to them. */
export async function purgeAbandonedFiles(): Promise<number> {
  const { rows } = await getPgPool().query<{ id: string; key: string }>(
    `SELECT id::text, storage_path AS key FROM uploads
      WHERE status IN ('cancelled', 'failed') AND storage_path IS NOT NULL AND updated_at < NOW() - INTERVAL '30 days' ORDER BY updated_at LIMIT 1000`,
  );
  for (const { id, key } of rows) {
    await deleteUploadObject(key);
    await getPgPool().query('UPDATE uploads SET storage_path = NULL WHERE id = $1', [id]);
  }
  return rows.length;
}

export async function enqueueUpload(request: UploadRequest): Promise<UploadResult> {
  validateUpload(request);
  const pool = getPgPool();
  const hash = createHash('sha256').update(request.buffer).digest('hex');
  // The same file again leads back to the upload in progress. One that is finished
  // does not count: after a new fiscal rule, or to restore figures, it is uploaded again.
  const inProgress = async (): Promise<UploadResult | null> => {
    const { rows } = await pool.query(
      `SELECT id::text, status FROM uploads WHERE hash = $1 AND status NOT IN ('failed', 'cancelled', 'persisted')`,
      [hash],
    );
    if (rows.length === 0) return null;
    if (request.actor && !(await isUploadVisible(pool, rows[0].id, request.actor))) {
      throw new AppError('Berkas yang sama sedang ditinjau pengguna lain. Tunggu sampai selesai, atau minta admin membatalkannya', 409, { code: 'UPLOAD_IN_PROGRESS' });
    }
    return { uploadId: rows[0].id, status: rows[0].status, hash, alreadyUploaded: true };
  };
  const existing = await inProgress();
  if (existing) return existing;

  // The name comes from the sender, so it is no part of the address; the record keeps it.
  const storageKey = `${randomUUID()}.${detectUploadKind(request.buffer)}`;
  await storeUploadObject(storageKey, request.buffer, request.mimetype).catch((err: unknown) => {
    if (!isUnavailable(err)) throw err;
    logger.error({ err }, '[uploads] The file storage does not take files');
    throw new AppError('Penyimpanan berkas sedang tidak dapat dihubungi. Berkas ini belum diterima; unggah lagi beberapa menit lagi', 503, { code: 'UNAVAILABLE' });
  });
  const { rows } = await pool.query(
    `INSERT INTO uploads(filename, mimetype, size_bytes, hash, status, storage_path, created_by)
     VALUES($1, $2, $3, $4, 'queued', $5, $6)
     ON CONFLICT DO NOTHING
     RETURNING id::text, status`,
    [request.filename, request.mimetype, request.size, hash, storageKey, request.actor?.id ?? null],
  );
  // The same file arrived twice at the same moment.
  if (rows.length === 0) {
    const other = await inProgress();
    if (other) return other;
    throw new AppError('Berkas ini baru saja diproses. Coba lagi', 409);
  }
  const uploadId = String(rows[0].id);
  await queueUpload(uploadId);
  return { uploadId, status: 'queued', hash, alreadyUploaded: false };
}

/** Uploads visible to the actor (region-scope visibility predicate; unrestricted = all). */
export async function listUploads(actor: ScopeActor): Promise<UploadRecord[]> {
  const scope = await getUserScope(actor);
  const filter = scopeFilterSql(actor.id, scope, 'u', 1);
  const where = filter.clause ? ` WHERE ${filter.clause}` : '';
  const { rows } = await getPgPool().query(
    `${UPLOAD_LIST_SELECT}${where} ORDER BY u.created_at DESC LIMIT 100`,
    filter.params,
  );
  return rows.map((row) => ({ ...rowToRecord(row), fileAvailable: mayReadFile(row, actor, scope) }));
}

/** Unlike the rows that were read, the file may hold every region. So a limit on regions leaves only one's own. */
const mayReadFile = (row: Record<string, unknown>, actor: ScopeActor, scope: UserScope): boolean =>
  row.storage_path !== null && (scope.unrestricted || row.created_by === actor.id);

/** `undefined` (-> 404) when missing OR not visible to a scoped actor; existence is not revealed. */
export async function getUpload(uploadId: string, actor: ScopeActor): Promise<UploadRecord | undefined> {
  const scope = await getUserScope(actor);
  const filter = scopeFilterSql(actor.id, scope, 'u', 2);
  const where = filter.clause ? ` AND ${filter.clause}` : '';
  const { rows } = await getPgPool().query(`${UPLOAD_WITH_APPROVAL_SELECT} WHERE u.id = $1${where}`, [uploadId, ...filter.params]);
  return rows.length ? { ...rowToRecord(rows[0]), fileAvailable: mayReadFile(rows[0], actor, scope) } : undefined;
}

const FILE_TYPES: Record<string, string> = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv; charset=utf-8' };

/** The file as it was sent. Null when there is none, or none for this person. */
export async function openUploadFile(uploadId: string, actor: ScopeActor): Promise<{ filename: string; contentType: string; content: Buffer } | null> {
  const upload = await getUpload(uploadId, actor);
  if (!upload?.fileAvailable) return null;
  const { rows } = await getPgPool().query<{ storage_path: string }>('SELECT storage_path FROM uploads WHERE id = $1', [uploadId]);
  const content = await readUploadObject(rows[0].storage_path);
  // What the sender said about its type is not repeated.
  return content && { filename: upload.filename, contentType: FILE_TYPES[detectUploadKind(content)] ?? 'application/octet-stream', content };
}

const STAGED_ROW_COLUMNS = `
  id::text, upload_id::text, row_number, revision, raw_values,
  province_raw, region_raw, code_bps_raw, source_raw,
  region_id::text, region_level, region_code, region_name, province_region_id::text,
  period, revenue_type, gross_amount, share_amount, net_amount, target_amount,
  status, excluded, unchanged, input->>'location' AS location, input->>'regionInFile' AS region_in_file,
  input->>'revenueTypeRaw' AS revenue_type_raw,
  error_count, warning_count, created_at, updated_at`;

export async function getUploadRows(
  uploadId: string,
  page: number,
  pageSize: number,
  actor: ScopeActor,
  { onlyFindings = false }: { onlyFindings?: boolean } = {},
): Promise<{ data: StagedUploadRow[]; total: number; page: number; pageSize: number; totalPages: number }> {
  const safePage = Math.max(1, Number.isFinite(page) ? page : 1);
  const safePageSize = Math.min(1000, Math.max(1, Number.isFinite(pageSize) ? pageSize : 50));
  const pool = getPgPool();
  if (!(await isUploadVisible(pool, uploadId, actor))) {
    throw new AppError('Unggahan tidak ditemukan', 404);
  }
  const which = `upload_id = $1${onlyFindings ? ' AND error_count + warning_count > 0' : ''}`;
  const countResult = await pool.query(`SELECT COUNT(*)::int AS total FROM staged_upload_rows WHERE ${which}`, [uploadId]);
  const total = Number(countResult.rows[0]?.total ?? 0);
  const result = await pool.query(
    `SELECT ${STAGED_ROW_COLUMNS}
       FROM staged_upload_rows
      WHERE ${which}
      ORDER BY row_number
      LIMIT $2 OFFSET $3`,
    [uploadId, safePageSize, (safePage - 1) * safePageSize],
  );
  const findings = await currentFindings(pool, uploadId, result.rows.map((row) => String(row.id)));
  const data = result.rows.map((row) => rowToStaged(row, findings.get(String(row.id)) ?? []));
  return { data, total, page: safePage, pageSize: safePageSize, totalPages: Math.ceil(total / safePageSize) };
}

async function currentRow(client: PoolClient, uploadId: string, rowId: string): Promise<Record<string, unknown>> {
  const result = await client.query(
    `SELECT ${STAGED_ROW_COLUMNS}
       FROM staged_upload_rows
      WHERE upload_id = $1 AND id::text = $2`,
    [uploadId, rowId],
  );
  if (result.rows.length === 0) throw new AppError('Baris unggahan tidak ditemukan', 404);
  return result.rows[0];
}

/** What an edit of the visible fields means for the values read from the file. */
function patchedInput(patch: StagedRowPatch, currentRegion: string): Partial<ParsedUploadRow> {
  const input: Partial<ParsedUploadRow> = {};
  const text = (value: unknown) => String(value ?? '').trim();
  if (patch.province !== undefined) input.provinceRaw = text(patch.province);
  if (patch.region !== undefined) {
    input.regionRaw = text(patch.region);
    // Correcting the name replaces the code from the file, which would otherwise win.
    if (input.regionRaw !== currentRegion) Object.assign(input, { codeBpsRaw: '', regionIdRaw: '' });
  }
  if (patch.codeBps !== undefined) Object.assign(input, { codeBpsRaw: text(patch.codeBps), regionIdRaw: '' });
  if (patch.source !== undefined) input.sourceRaw = text(patch.source);
  if (patch.revenueType !== undefined) input.revenueTypeRaw = text(patch.revenueType);
  if (patch.period !== undefined) input.periodRaw = patch.period;
  // Typed by the operator: whole rupiah, whatever the file counted in or got wrong.
  if (patch.grossAmount !== undefined) Object.assign(input, { grossRaw: patch.grossAmount, unit: undefined, problem: undefined });
  if (patch.shareAmount !== undefined) input.shareRaw = patch.shareAmount;
  if (patch.netAmount !== undefined) input.netRaw = patch.netAmount;
  if (patch.targetAmount !== undefined) input.targetRaw = patch.targetAmount;
  return input;
}

async function currentFindings(client: Pick<PoolClient, 'query'>, uploadId: string, rowIds?: readonly string[]): Promise<Map<string, UploadErrorDetail[]>> {
  const { rows } = await client.query(
    `SELECT f.id::text, f.staged_row_id::text, s.row_number, f.severity, f.code, f.column_name, f.message, f.details
       FROM upload_validation_findings f
       JOIN staged_upload_rows s ON s.id = f.staged_row_id AND s.revision = f.revision
      WHERE f.upload_id = $1 AND NOT s.excluded AND ($2::uuid[] IS NULL OR s.id = ANY($2))
      ORDER BY s.row_number, f.severity, f.code`,
    [uploadId, rowIds ?? null],
  );
  const byRow = new Map<string, UploadErrorDetail[]>();
  for (const finding of rows as Array<Record<string, unknown>>) {
    const key = String(finding.staged_row_id);
    byRow.set(key, [
      ...(byRow.get(key) ?? []),
      {
        id: String(finding.id),
        row: Number(finding.row_number),
        column: String(finding.column_name ?? ''),
        code: String(finding.code),
        severity: finding.severity as UploadErrorDetail['severity'],
        message: String(finding.message),
        details: parseJson<Record<string, unknown>>(finding.details, {}),
      },
    ]);
  }
  return byRow;
}

export async function updateUploadRow(
  uploadId: string,
  rowId: string,
  patch: StagedRowPatch,
  actor: ScopeActor,
  expectedRevision?: number,
): Promise<StagedUploadRow> {
  const actorId = actor.id;
  return inTransaction(async (client) => {
    // The upload is what edits, confirmation and cancellation all lock first, so
    // they queue instead of deadlocking and never see each other half done.
    const { rows: uploads } = await client.query<{ status: string }>('SELECT status FROM uploads WHERE id = $1 FOR UPDATE', [uploadId]);
    const scope = await getUserScope(actor, client);
    // Scoped operators: the upload must be visible (404 otherwise, existence not revealed).
    if (uploads.length === 0 || (!scope.unrestricted && !(await isUploadVisible(client, uploadId, actor)))) {
      throw new AppError('Unggahan tidak ditemukan', 404);
    }
    if (!REVIEWABLE.includes(uploads[0].status)) {
      throw new AppError('Unggahan ini tidak lagi menunggu tinjauan, sehingga barisnya tidak dapat diubah', 409);
    }
    const row = await currentRow(client, uploadId, rowId);
    if (expectedRevision !== undefined && Number(row.revision) !== expectedRevision) {
      throw new AppError('Baris telah berubah; muat ulang sebelum mengedit', 409);
    }
    // Leaving a row out is always possible: files often hold more regions than one may work on.
    const leavesOut = patch.excluded === true && Object.entries(patch).every(([field, value]) => field === 'excluded' || value === undefined);
    // A NULL current region is ignored so scoped operators can fix unresolved rows in their own upload.
    if (!scope.unrestricted && row.region_id && !leavesOut) {
      await assertRegionsInScope(actor, [String(row.region_id)], client);
    }
    await revalidateRows(client, uploadId, actorId, {
      rowId,
      input: patchedInput(patch, String(row.region_raw ?? '')),
      excluded: patch.excluded,
    });
    const updated = await currentRow(client, uploadId, rowId);
    // The corrected region must be known and inside the scope.
    if (!scope.unrestricted && !updated.excluded) {
      if (!updated.region_id) {
        throw new AppError(
          'Wilayah pada baris ini belum dikenali; isi kode BPS atau nama wilayah dalam cakupan akses Anda.',
          403,
          { code: REGION_SCOPE_CODE, regionIds: [] },
        );
      }
      await assertRegionsInScope(actor, [String(updated.region_id)], client);
    }
    return rowToStaged(updated, (await currentFindings(client, uploadId, [rowId])).get(rowId) ?? []);
  });
}

/**
 * A month counts in the scores of the months after it as well. Best-effort: a
 * Redis outage delays alerts but never fails the confirm request.
 */
async function enqueueAlertsForPeriods(periods: Iterable<string>): Promise<void> {
  const [current, touched] = [currentPeriod(), new Set<string>()];
  for (const period of periods) for (const month of listMonths(period, addMonths(period, HISTORY_MONTHS))) if (month <= current) touched.add(month);
  try {
    for (const period of touched) await enqueueAlertEvaluation(period);
  } catch (err) {
    logger.warn({ err }, '[upload] Failed to enqueue alert evaluation');
  }
}

export async function confirmUpload(uploadId: string, actor: ScopeActor, input: ConfirmUploadInput = {}): Promise<UploadRecord> {
  const actorId = actor.id;
  const confirmedPeriods = new Set<string>();
  const result = await inTransaction(async (client): Promise<UploadRecord | { outdated: number }> => {
    const uploadResult = await client.query('SELECT * FROM uploads WHERE id = $1 FOR UPDATE', [uploadId]);
    if (uploadResult.rows.length === 0) throw new AppError('Unggahan tidak ditemukan', 404);
    // Region scope BEFORE any status branch: a scoped operator learns nothing about out-of-scope uploads.
    if (!(await isUploadVisible(client, uploadId, actor))) throw new AppError('Unggahan tidak ditemukan', 404);
    const upload = uploadResult.rows[0] as Record<string, unknown>;
    if (upload.status === 'persisted') return rowToRecord(upload);
    if (upload.status === 'cancelled') throw new AppError('Unggahan telah dibatalkan', 409);
    if (!REVIEWABLE.includes(String(upload.status))) {
      throw new AppError('Unggahan belum siap dikonfirmasi', 409);
    }
    await lockSavedFigures(client);

    // The database may have moved on since these rows were staged: a period locked,
    // the same region saved from another file, a new fiscal rule.
    const outdated = await revalidateRows(client, uploadId, actorId);

    const { rows } = await client.query<{ regionId: string | null; period: string | null }>(
      `SELECT DISTINCT region_id::text AS "regionId", to_char(period, 'YYYY-MM') AS period FROM staged_upload_rows WHERE upload_id = $1 AND NOT excluded`,
      [uploadId],
    );
    // Every staged region must be in the actor's scope (no-op when unrestricted;
    // zero resolvable staged rows for a scoped operator -> 403).
    const scope = await getUserScope(actor, client);
    if (!scope.unrestricted) {
      await assertRegionsInScope(
        actor,
        rows.map((row) => row.regionId).filter((regionId): regionId is string => typeof regionId === 'string'),
        client,
      );
    }
    const lockedPeriods = await findLockedPeriods(
      rows.map((row) => row.period).filter((period): period is string => typeof period === 'string'),
      client,
    );
    if (lockedPeriods.length > 0) {
      throw new AppError(
        `Periode ${lockedPeriods.join(', ')} telah dikunci oleh admin; unggahan tidak dapat dikonfirmasi.`,
        409,
        { lockedPeriods },
      );
    }
    if (outdated.length > 0) {
      // Commit the new findings so the operator sees them, and ask for another look.
      return { outdated: outdated.length };
    }

    const findingsByRow = await currentFindings(client, uploadId);
    const findings = [...findingsByRow.values()].flat();
    const errors = findings.filter((finding) => finding.severity === 'error');
    if (errors.length > 0) {
      throw new AppError('Unggahan berisi kesalahan validasi yang harus diperbaiki', 409, { findings: errors });
    }
    if (rows.length === 0) throw new AppError('Semua baris diabaikan; tidak ada yang dapat disimpan', 409);
    const acknowledged = new Set(input.acknowledgedWarningIds ?? []);
    const unacknowledged = findings.filter((finding) => !finding.id || !acknowledged.has(finding.id));
    if (unacknowledged.length > 0) {
      throw new AppError('Semua peringatan harus disetujui sebelum konfirmasi', 409, { findings: unacknowledged });
    }

    await client.query(`UPDATE uploads SET status = 'committing', updated_at = NOW() WHERE id = $1`, [uploadId]);
    // `unchanged` rows are already stored exactly like this. Writing them again
    // would move published figures to an upload nobody has approved.
    const { rows: periods } = await client.query<{ period: string }>(
      `WITH saved AS (
         INSERT INTO payments(id, region_id, period, amount, source, revenue_type, fiscal_rule_id, meta,
                              gross_amount, share_amount, net_amount, target_amount, upload_id)
         SELECT gen_random_uuid(), s.region_id, s.period, s.gross_amount, s.source_raw, s.revenue_type, s.fiscal_rule_id,
                jsonb_build_object('uploadId', $1::text, 'rowNumber', s.row_number, 'rawValues', s.raw_values, 'confirmedBy', $2::text,
                  'validationWarnings', COALESCE((SELECT jsonb_agg(f.code ORDER BY f.code) FROM upload_validation_findings f
                                                   WHERE f.staged_row_id = s.id AND f.revision = s.revision AND f.severity = 'warning'), '[]'::jsonb)),
                s.gross_amount, s.share_amount, s.net_amount, s.target_amount, $1::uuid
           FROM staged_upload_rows s
          WHERE s.upload_id = $1::uuid AND NOT s.excluded AND NOT s.unchanged AND s.gross_amount IS NOT NULL
         ON CONFLICT(region_id, period, revenue_type, source) DO UPDATE SET
           -- Visitors keep seeing the last published figure until this one is published.
           (published_gross_amount, published_share_amount, published_net_amount) = (
             SELECT CASE WHEN f.is_published THEN f.gross_amount ELSE payments.published_gross_amount END,
                    CASE WHEN f.is_published THEN f.share_amount ELSE payments.published_share_amount END,
                    CASE WHEN f.is_published THEN f.net_amount ELSE payments.published_net_amount END
               FROM payment_facts f WHERE f.payment_id = payments.id),
           amount = EXCLUDED.amount, gross_amount = EXCLUDED.gross_amount, share_amount = EXCLUDED.share_amount,
           net_amount = EXCLUDED.net_amount, target_amount = EXCLUDED.target_amount, fiscal_rule_id = EXCLUDED.fiscal_rule_id,
           upload_id = EXCLUDED.upload_id, meta = EXCLUDED.meta, updated_at = NOW()
         RETURNING period)
       SELECT DISTINCT to_char(period, 'YYYY-MM') AS period FROM saved`,
      [uploadId, actorId],
    );
    for (const { period } of periods) confirmedPeriods.add(period);
    const { rows: targetPeriods } = await client.query<{ period: string }>(
      `WITH saved AS (
         INSERT INTO revenue_targets(region_id, period, revenue_type, target, created_by, updated_by, upload_id)
         SELECT DISTINCT region_id, period, revenue_type, target_amount, $2, $2, $1::uuid
           FROM staged_upload_rows
          WHERE upload_id = $1::uuid AND NOT excluded AND target_amount IS NOT NULL
         ON CONFLICT(region_id, period, revenue_type) DO UPDATE SET
           published_target = (SELECT f.public_target FROM target_facts f
                                WHERE (f.region_id, f.period, f.revenue_type) = (revenue_targets.region_id, revenue_targets.period, revenue_targets.revenue_type)),
           target = EXCLUDED.target, upload_id = EXCLUDED.upload_id, updated_by = EXCLUDED.updated_by, updated_at = NOW()
          WHERE revenue_targets.target IS DISTINCT FROM EXCLUDED.target
         RETURNING period)
       SELECT DISTINCT to_char(period, 'YYYY-MM') AS period FROM saved`,
      [uploadId, actorId],
    );
    const savedPeriods = [...new Set([...periods, ...targetPeriods].map(({ period }) => period))];
    // From here on the data exists but is not approved. A workflow from the start
    // is what tells it apart from old data, which has none and counts as published.
    if (savedPeriods.length > 0) {
      await client.query(
        `INSERT INTO approval_workflows(upload_id, period, status) VALUES ($1, ($2 || '-01')::date, 'draft') ON CONFLICT (upload_id) DO NOTHING`,
        [uploadId, savedPeriods.length === 1 ? savedPeriods[0] : null],
      );
    }
    const updatedResult = await client.query(
      `UPDATE uploads SET status = 'persisted', confirmed_by = $2, confirmed_at = NOW(),
          committed_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [uploadId, actorId],
    );
    return rowToRecord(updatedResult.rows[0]);
  });

  if ('outdated' in result) {
    throw new AppError(
      `Data berubah sejak berkas ini diperiksa: ${result.outdated} baris perlu ditinjau lagi sebelum disimpan.`,
      409,
      { code: 'UPLOAD_OUTDATED', rows: result.outdated },
    );
  }
  if (result.status === 'persisted') {
    await refreshRevenue();
    uploadsTotal.inc({ status: 'persisted' });
    // After the MV refresh AND the watchlist cache invalidation, so the evaluator reads fresh data.
    await enqueueAlertsForPeriods(confirmedPeriods);
  }
  return result;
}

export async function cancelUpload(uploadId: string, actor: ScopeActor): Promise<UploadRecord> {
  const actorId = actor.id;
  return inTransaction(async (client) => {
    const result = await client.query('SELECT * FROM uploads WHERE id = $1 FOR UPDATE', [uploadId]);
    if (result.rows.length === 0) throw new AppError('Unggahan tidak ditemukan', 404);
    // Only an admin or the upload's creator may cancel, whatever the operator's region scope.
    // Checked before any status branch so a denied caller learns nothing from the early returns.
    const scope = await getUserScope(actor, client);
    if (!scope.unrestricted && !(await isUploadVisible(client, uploadId, actor))) {
      // Out of the scoped operator's regions: the upload is not revealed.
      throw new AppError('Unggahan tidak ditemukan', 404);
    }
    if (actor.role !== 'admin' && result.rows[0].created_by !== actor.id) {
      throw new AppError('Hanya pengunggah atau admin yang dapat membatalkan unggahan ini', 403, { code: REGION_SCOPE_CODE });
    }
    if (result.rows[0].status === 'persisted') throw new AppError('Unggahan yang sudah tersimpan tidak dapat dibatalkan', 409);
    if (result.rows[0].status === 'cancelled') return rowToRecord(result.rows[0]);
    const updated = await client.query(
      `UPDATE uploads SET status = 'cancelled', cancelled_by = $2, cancelled_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [uploadId, actorId],
    );
    return rowToRecord(updated.rows[0]);
  });
}

function aliasRow(row: Record<string, unknown>): RegionAlias {
  return {
    id: String(row.id),
    aliasId: String(row.id),
    alias: String(row.alias),
    normalizedAlias: String(row.normalized_alias),
    regionId: String(row.region_id),
    level: Number(row.level),
    parentId: (row.parent_id as string | null) ?? null,
    active: Boolean(row.active),
    createdBy: String(row.created_by),
    updatedBy: String(row.updated_by),
    createdAt: dbTimestamp(row.created_at),
    updatedAt: dbTimestamp(row.updated_at),
    region: row.region_code ? { code: String(row.region_code), name: String(row.region_name) } : undefined,
    regionName: row.region_name ? String(row.region_name) : undefined,
  };
}

export async function listRegionAliases(
  params: { regionId?: string; provinceId?: string; query?: string; active?: boolean; scope?: readonly string[] } = {},
): Promise<RegionAlias[]> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (params.scope) {
    values.push(params.scope);
    conditions.push(`a.region_id = ANY($${values.length}::uuid[])`);
  }
  if (params.regionId) {
    values.push(params.regionId);
    conditions.push(`a.region_id = $${values.length}`);
  }
  if (params.active !== undefined) {
    values.push(params.active);
    conditions.push(`a.active = $${values.length}`);
  }
  if (params.provinceId) {
    values.push(params.provinceId);
    conditions.push(`(r.id::text = $${values.length} OR r.parent_id::text = $${values.length})`);
  }
  if (params.query) {
    values.push(`%${normalizeAlias(params.query)}%`);
    conditions.push(`a.normalized_alias LIKE $${values.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const result = await getPgPool().query(
    `SELECT a.*, r.code_bps AS region_code, r.name AS region_name
       FROM region_aliases a JOIN regions r ON r.id = a.region_id
      ${where} ORDER BY a.normalized_alias`,
    values,
  );
  return result.rows.map(aliasRow);
}

async function regionAliasContext(regionIdOrCode: string): Promise<{ regionId: string; level: number; parentId: string | null }> {
  const result = await getPgPool().query(
    'SELECT id::text, level, parent_id::text FROM regions WHERE id::text = $1 OR code_bps = $1 LIMIT 1',
    [regionIdOrCode],
  );
  if (result.rows.length === 0) throw new AppError('Wilayah tidak ditemukan', 404);
  return {
    regionId: String(result.rows[0].id),
    level: Number(result.rows[0].level),
    parentId: result.rows[0].parent_id ?? null,
  };
}

export async function createRegionAlias(input: RegionAliasInput, actor: ScopeActor): Promise<RegionAlias> {
  const actorId = actor.id;
  const alias = input.alias.trim();
  if (!alias || alias.length > 200) throw new AppError('Alias harus berisi 1-200 karakter', 400);
  const normalized = normalizeAlias(alias);
  if (!normalized) throw new AppError('Alias harus berisi huruf atau angka', 400);
  const context = await regionAliasContext(input.regionId);
  await assertRegionsInScope(actor, [context.regionId]);
  // A name applies to every file of every user, also for regions this person cannot see.
  if (!(await getUserScope(actor)).unrestricted) {
    throw new AppError('Nama lain wilayah berlaku untuk semua pengguna. Minta admin menambahkannya', 403, { code: REGION_SCOPE_CODE });
  }
  try {
    const result = await getPgPool().query(
      `INSERT INTO region_aliases(alias, normalized_alias, region_id, level, parent_id, created_by, updated_by)
       VALUES($1, $2, $3, $4, $5, $6, $6)
       RETURNING *`,
      [alias, normalized, context.regionId, context.level, context.parentId, actorId],
    );
    return aliasRow(result.rows[0]);
  } catch (error) {
    if (String(error).includes('region_aliases_scope_idx')) throw new AppError('Alias sudah ada dalam cakupan ini', 409);
    throw error;
  }
}

export async function updateRegionAlias(
  aliasId: string,
  input: Partial<RegionAliasInput> & { active?: boolean },
  actor: ScopeActor,
): Promise<RegionAlias> {
  const actorId = actor.id;
  const existing = await getPgPool().query('SELECT * FROM region_aliases WHERE id = $1', [aliasId]);
  if (existing.rows.length === 0) throw new AppError('Alias wilayah tidak ditemukan', 404);
  const alias = input.alias === undefined ? String(existing.rows[0].alias) : input.alias.trim();
  if (input.alias !== undefined && (!alias || alias.length > 200)) throw new AppError('Alias harus berisi 1-200 karakter', 400);
  const normalized = normalizeAlias(alias);
  if (!normalized) throw new AppError('Alias harus berisi huruf atau angka', 400);
  const regionContext = await regionAliasContext(input.regionId ?? String(existing.rows[0].region_id));
  const regionId = regionContext.regionId;
  // Admin-only route today (admin is unrestricted); checked anyway so a role change cannot open a hole.
  await assertRegionsInScope(actor, [String(existing.rows[0].region_id), regionId]);
  try {
    const result = await getPgPool().query(
      `UPDATE region_aliases SET alias = $2, normalized_alias = $3, region_id = $4,
          level = $5, parent_id = $6, active = COALESCE($7, active), updated_by = $8, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [aliasId, alias, normalized, regionId, regionContext.level, regionContext.parentId, input.active ?? null, actorId],
    );
    return aliasRow(result.rows[0]);
  } catch (error) {
    const pg = error as { code?: string; constraint?: string };
    if (pg?.code === '23505' && pg.constraint === 'region_aliases_scope_idx') {
      throw new AppError('Alias sudah ada dalam cakupan ini', 409);
    }
    throw error;
  }
}

export async function deactivateRegionAlias(aliasId: string, actor: ScopeActor): Promise<RegionAlias> {
  return updateRegionAlias(aliasId, { active: false }, actor);
}

export const uploadService = {
  enqueueUpload,
  listUploads,
  getUpload,
  openUploadFile,
  getUploadRows,
  updateUploadRow,
  confirmUpload,
  cancelUpload,
  listRegionAliases,
  createRegionAlias,
  updateRegionAlias,
  deactivateRegionAlias,
};
