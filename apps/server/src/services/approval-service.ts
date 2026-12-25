
import { approvalNeedsSecondPerson } from '../config/approval';
import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { hasMinimumRole, isRole } from '../middleware/auth';
import { periodLabel } from '../reports/report-sections';
import { AppError } from '../utils/app-error';
import { dbPeriod, dbTimestamp } from '../utils/db-period';
import { APPROVAL_STATUSES as APPROVAL_STATUS_VALUES } from '../types/approval';
import { PERIOD_PATTERN } from '../utils/period';

import { notify } from './notification-service';
import { refreshRevenue } from './revenue-read-model';
import { lockSavedFigures } from './save-lock';
import { assertUploadRegionsInScope } from './scope-service';
import { announcingChanges, releaseDeliveries } from './webhook-service';

import type { PoolClient } from 'pg';
import type {
  ApprovalActor,
  ApprovalListOptions,
  ApprovalListResult,
  ApprovalWorkflowListItem,
  ApprovalReviewInput,
  ApprovalStatus,
  ApprovalTransition,
  ApprovalWorkflow,
  FiscalPeriodLock,
} from '../types/approval';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

/** Indonesian, user-facing message for a write blocked by a fiscal period lock. */
export function lockedPeriodMessage(period: string): string {
  return `Periode ${period} telah dikunci oleh admin.`;
}

type ApprovalRow = Record<string, unknown>;

export function normalizeFiscalPeriod(value: unknown): string;
export function normalizeFiscalPeriod(value: unknown, required: true): string;
export function normalizeFiscalPeriod(value: unknown, required: false): string | undefined;
export function normalizeFiscalPeriod(value: unknown, required = true): string | undefined {
  if (value === undefined || value === null || value === '') {
    if (required) {
      throw new AppError('Periode fiskal wajib diisi', 400);
    }
    return undefined;
  }

  if (typeof value !== 'string' || !PERIOD_PATTERN.test(value)) {
    throw new AppError('Periode fiskal harus berformat YYYY-MM', 400);
  }

  return value;
}

function toDatabasePeriod(period: string): string {
  return `${period}-01`;
}

/**
 * node-pg returns DATE columns as Date objects at local midnight, so the period
 * must be read with local getters (dbPeriod); toISOString() would shift a
 * 2026-07-01 DATE to 2026-06 in any timezone east of UTC (e.g. WIB).
 */
function fromDatabasePeriod(value: unknown): string | null {
  return dbPeriod(value);
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value) {
    return {};
  }

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch (_err) {
      return {};
    }
  }

  return typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function uploadPeriod(summary: unknown): string | undefined {
  const periodRange = toRecord(toRecord(summary).periodRange);
  const period = periodRange.from;
  if (typeof period !== 'string') {
    return undefined;
  }

  return normalizeFiscalPeriod(period, false);
}

function rowToWorkflow(row: ApprovalRow): ApprovalWorkflow {
  return {
    id: String(row.id),
    uploadId: String(row.upload_id),
    period: fromDatabasePeriod(row.period),
    status: row.status as ApprovalStatus,
    submittedBy: (row.submitted_by as string | null) ?? null,
    submittedAt: (row.submitted_at as string | null) ?? null,
    reviewedBy: (row.reviewed_by as string | null) ?? null,
    reviewedAt: (row.reviewed_at as string | null) ?? null,
    reviewNotes: (row.review_notes as string | null) ?? null,
    reviewMetadata: toRecord(row.review_metadata),
    approvedBy: (row.approved_by as string | null) ?? null,
    approvedAt: (row.approved_at as string | null) ?? null,
    publishedBy: (row.published_by as string | null) ?? null,
    publishedAt: (row.published_at as string | null) ?? null,
    createdAt: dbTimestamp(row.created_at),
    updatedAt: dbTimestamp(row.updated_at),
  };
}

function rowToLock(row: ApprovalRow): FiscalPeriodLock {
  return {
    period: fromDatabasePeriod(row.period) ?? '',
    lockedAt: dbTimestamp(row.locked_at),
    lockedBy: String(row.locked_by),
    reason: (row.reason as string | null) ?? null,
  };
}

function requireActor(actor: ApprovalActor, minimumRole: 'operator' | 'admin'): void {
  if (!actor.id || !isRole(actor.role) || !hasMinimumRole(actor.role, minimumRole)) {
    throw new AppError('Peran Anda tidak memiliki izin untuk tindakan ini', 403);
  }
}

async function assertPeriodUnlockedWithClient(client: PoolClient, period: string): Promise<void> {
  const result = await client.query<{ locked: boolean }>(
    `SELECT EXISTS(
       SELECT 1 FROM fiscal_period_locks WHERE period = $1::date
     ) AS locked`,
    [toDatabasePeriod(period)]
  );

  if (result.rows[0]?.locked) {
    throw new AppError(lockedPeriodMessage(period), 409, { lockedPeriods: [period] });
  }
}

export async function isFiscalPeriodLocked(period: string): Promise<boolean> {
  const normalizedPeriod = normalizeFiscalPeriod(period);
  const result = await getPgPool().query<{ locked: boolean }>(
    `SELECT EXISTS(
       SELECT 1 FROM fiscal_period_locks WHERE period = $1::date
     ) AS locked`,
    [toDatabasePeriod(normalizedPeriod)]
  );
  return Boolean(result.rows[0]?.locked);
}

export async function assertFiscalPeriodUnlocked(period: string): Promise<void> {
  const normalizedPeriod = normalizeFiscalPeriod(period);
  if (await isFiscalPeriodLocked(normalizedPeriod)) {
    throw new AppError(lockedPeriodMessage(normalizedPeriod), 409, { lockedPeriods: [normalizedPeriod] });
  }
}

/**
 * Returns the subset of `periods` (YYYY-MM) that are locked, sorted. Runs on
 * the caller's transaction client when one is given so the check sees the
 * same snapshot as the writes that follow.
 */
export async function findLockedPeriods(
  periods: Iterable<string>,
  client?: Pick<PoolClient, 'query'>
): Promise<string[]> {
  const unique = [...new Set([...periods].filter((period) => PERIOD_PATTERN.test(period)))];
  if (unique.length === 0) return [];
  const db = client ?? getPgPool();
  const result = await db.query<{ period: string }>(
    `SELECT to_char(period, 'YYYY-MM') AS period
       FROM fiscal_period_locks
      WHERE period = ANY($1::date[])
      ORDER BY period`,
    [unique.map(toDatabasePeriod)]
  );
  return result.rows.map((row) => String(row.period));
}

async function loadWorkflow(client: PoolClient, identifier: string, forUpdate = false): Promise<ApprovalRow> {
  const result = await client.query(
    `SELECT id::text, upload_id::text, period, status,
            submitted_by, submitted_at, reviewed_by, reviewed_at,
            review_notes, review_metadata, approved_by, approved_at,
            published_by, published_at, created_at, updated_at
       FROM approval_workflows
      WHERE id::text = $1 OR upload_id::text = $1
      LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
    [identifier]
  );

  if (result.rows.length === 0) {
    throw new AppError('Alur persetujuan tidak ditemukan', 404);
  }

  return result.rows[0] as ApprovalRow;
}

/** One upload may hold several months; none of them may be locked. */
async function assertWorkflowPeriodUnlocked(client: PoolClient, workflow: ApprovalRow): Promise<void> {
  const { rows } = await client.query<{ period: string }>(
    `SELECT DISTINCT to_char(period, 'YYYY-MM') AS period
       FROM staged_upload_rows WHERE upload_id = $1::uuid AND NOT excluded AND NOT unchanged AND period IS NOT NULL
      ORDER BY 1`,
    [String(workflow.upload_id)],
  );
  const own = fromDatabasePeriod(workflow.period);
  for (const period of new Set([...(own ? [own] : []), ...rows.map((row) => row.period)])) {
    await assertPeriodUnlockedWithClient(client, period);
  }
}

async function appendTransition(
  client: PoolClient,
  workflowId: string,
  eventType: ApprovalTransition['eventType'],
  fromStatus: ApprovalStatus | null,
  toStatus: ApprovalStatus,
  actor: ApprovalActor,
  notes: string | null = null,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  await client.query(
    `INSERT INTO approval_workflow_events(
       workflow_id, event_type, from_status, to_status,
       actor_id, actor_role, notes, metadata
     ) VALUES($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      workflowId,
      eventType,
      fromStatus,
      toStatus,
      actor.id,
      actor.role,
      notes,
      JSON.stringify(metadata),
    ]
  );
}

/** Tells the people concerned, in the same transaction as the transition. */
async function tellAbout(client: PoolClient, step: 'submitted' | 'reviewed' | 'approved' | 'published', workflow: ApprovalWorkflow, actor: ApprovalActor, notes?: string | null): Promise<void> {
  if (step === 'reviewed' && !notes?.trim()) return;
  const { rows } = await client.query<{ filename: string; submitter: string | null }>(
    'SELECT u.filename, a.name AS submitter FROM uploads u LEFT JOIN users a ON a.id::text = $2 WHERE u.id = $1', [workflow.uploadId, workflow.submittedBy],
  );
  const file = rows[0]?.filename ?? 'berkas';
  const period = workflow.period ? ` untuk ${periodLabel(workflow.period)}` : '';
  const message = {
    submitted: { title: `Unggahan ${file} menunggu tinjauan`, body: `${rows[0]?.submitter ?? 'Seorang operator'} mengajukan ${file}${period} untuk disetujui.` },
    reviewed: { title: `Catatan peninjau untuk ${file}`, body: `Peninjau menulis tentang ${file}${period}:\n${notes}` },
    approved: { title: `Unggahan ${file} disetujui`, body: `Unggahan ${file}${period} disetujui dan menunggu publikasi.` },
    published: { title: `Unggahan ${file} dipublikasikan`, body: `Angka dari ${file}${period} kini terlihat oleh publik.` },
  }[step];
  await notify(
    client,
    step === 'submitted' ? { roles: ['admin'], except: actor.id } : { ids: workflow.submittedBy ? [workflow.submittedBy] : [], except: actor.id },
    { kind: 'approval', ...message, link: step === 'submitted' ? '/admin/approvals' : '/uploads' },
  );
}

export async function submitUpload(
  uploadId: string,
  actor: ApprovalActor,
  requestedPeriod?: string
): Promise<ApprovalWorkflow> {
  requireActor(actor, 'operator');
  const explicitPeriod = normalizeFiscalPeriod(requestedPeriod, false);

  let countedAsPublished = false;
  const submitted = await inTransaction(async (client) => {
    const uploadResult = await client.query(
      `SELECT id::text, status, summary
         FROM uploads
        WHERE id::text = $1
        FOR SHARE`,
      [uploadId]
    );

    if (uploadResult.rows.length === 0) {
      throw new AppError('Unggahan tidak ditemukan', 404);
    }
    // Region scope (Step 5.3): every staged region must be in the actor's scope;
    // a scoped operator is denied (403) for uploads with no staged rows.
    await assertUploadRegionsInScope(client, uploadId, actor);

    const upload = uploadResult.rows[0] as ApprovalRow;
    if (!['parsed', 'persisted'].includes(String(upload.status))) {
      throw new AppError('Unggahan belum siap diajukan untuk persetujuan', 409);
    }

    const existingResult = await client.query(
      `SELECT id::text, upload_id::text, period, status,
              submitted_by, submitted_at, reviewed_by, reviewed_at,
              review_notes, review_metadata, approved_by, approved_at,
              published_by, published_at, created_at, updated_at
         FROM approval_workflows
        WHERE upload_id::text = $1
        FOR UPDATE`,
      [uploadId]
    );

    const existing = existingResult.rows[0] as ApprovalRow | undefined;
    const existingPeriod = existing ? fromDatabasePeriod(existing.period) : null;
    // Confirmation already recorded the month it saved. The summary also counts
    // rows that were unchanged or empty, so it can start earlier.
    const derivedPeriod = explicitPeriod ?? existingPeriod ?? uploadPeriod(upload.summary);
    if (derivedPeriod) {
      await assertPeriodUnlockedWithClient(client, derivedPeriod);
    }

    let workflowId: string;
    if (existing) {
      if (existing.status !== 'draft') {
        throw new AppError(`Transisi persetujuan dari status ${String(existing.status)} tidak valid`, 409);
      }

      if (existingPeriod && derivedPeriod && existingPeriod !== derivedPeriod) {
        throw new AppError('Periode alur persetujuan tidak dapat diubah', 409);
      }
      workflowId = String(existing.id);
    } else {
      const insertResult = await client.query(
        `INSERT INTO approval_workflows(upload_id, period, status)
         VALUES($1, $2::date, 'draft')
         RETURNING id::text`,
        [uploadId, derivedPeriod ? toDatabasePeriod(derivedPeriod) : null]
      );
      workflowId = String(insertResult.rows[0].id);
      // Without a workflow its figures count as published. Visitors keep them while somebody looks at them after all.
      const kept = await client.query(
        `UPDATE payments SET published_gross_amount = COALESCE(gross_amount, amount), published_share_amount = share_amount, published_net_amount = net_amount
          WHERE upload_id = $1 AND published_gross_amount IS NULL`,
        [uploadId],
      );
      countedAsPublished = Boolean(kept.rowCount);
    }

    const updatedResult = await client.query(
      `UPDATE approval_workflows
          SET status = 'under_review',
              period = COALESCE(period, $2::date),
              submitted_by = $3,
              submitted_at = NOW(),
              updated_at = NOW()
        WHERE id = $1
        RETURNING id::text, upload_id::text, period, status,
                  submitted_by, submitted_at, reviewed_by, reviewed_at,
                  review_notes, review_metadata, approved_by, approved_at,
                  published_by, published_at, created_at, updated_at`,
      [workflowId, derivedPeriod ? toDatabasePeriod(derivedPeriod) : null, actor.id]
    );

    await appendTransition(client, workflowId, 'submit', 'draft', 'under_review', actor, null, { period: derivedPeriod ?? null });
    const workflow = rowToWorkflow(updatedResult.rows[0] as ApprovalRow);
    await tellAbout(client, 'submitted', workflow, actor);
    return workflow;
  });
  if (countedAsPublished) await refreshRevenue();
  return submitted;
}

export async function reviewWorkflow(
  identifier: string,
  actor: ApprovalActor,
  input: ApprovalReviewInput = {}
): Promise<ApprovalWorkflow> {
  requireActor(actor, 'operator');
  if (input.notes !== undefined && input.notes.length > 4000) {
    throw new AppError('Catatan tinjauan maksimal 4000 karakter', 400);
  }

  return inTransaction(async (client) => {
    const workflow = await loadWorkflow(client, identifier, true);
    await assertUploadRegionsInScope(client, String(workflow.upload_id), actor);
    if (workflow.status !== 'under_review') {
      throw new AppError(`Transisi persetujuan dari status ${String(workflow.status)} tidak valid`, 409);
    }
    await assertWorkflowPeriodUnlocked(client, workflow);

    const metadata = input.metadata ?? {};
    const updatedResult = await client.query(
      `UPDATE approval_workflows
          SET reviewed_by = $2,
              reviewed_at = NOW(),
              review_notes = COALESCE($3, review_notes),
              review_metadata = CASE WHEN $4::jsonb IS NULL THEN review_metadata ELSE $4::jsonb END,
              updated_at = NOW()
        WHERE id = $1
        RETURNING id::text, upload_id::text, period, status,
                  submitted_by, submitted_at, reviewed_by, reviewed_at,
                  review_notes, review_metadata, approved_by, approved_at,
                  published_by, published_at, created_at, updated_at`,
      [
        String(workflow.id),
        actor.id,
        input.notes ?? null,
        input.metadata === undefined ? null : JSON.stringify(metadata),
      ]
    );

    await appendTransition(
      client,
      String(workflow.id),
      'review',
      'under_review',
      'under_review',
      actor,
      input.notes ?? null,
      metadata
    );

    const reviewed = rowToWorkflow(updatedResult.rows[0] as ApprovalRow);
    await tellAbout(client, 'reviewed', reviewed, actor, input.notes);
    return reviewed;
  });
}

/**
 * True when this person uploaded or saved the file and an administrator who did neither could approve it. Without
 * such a person nobody could, so then it goes on by itself. Submitting it is not bringing figures in: whoever does that
 * for a colleague is already the second person. `actor`: a placeholder in the query around it, over uploads `u`.
 */
const ownUploadSql = (actor: string) => `(${actor}::text IN (u.created_by, u.confirmed_by) IS TRUE
  AND EXISTS (SELECT 1 FROM users other WHERE other.role = 'admin' AND other.disabled_at IS NULL
                AND (other.id::text IN (u.created_by, u.confirmed_by)) IS NOT TRUE))`;

export async function approveWorkflow(
  identifier: string,
  actor: ApprovalActor
): Promise<ApprovalWorkflow> {
  requireActor(actor, 'admin');

  return inTransaction(async (client) => {
    const workflow = await loadWorkflow(client, identifier, true);
    if (workflow.status !== 'under_review') {
      throw new AppError(`Transisi persetujuan dari status ${String(workflow.status)} tidak valid`, 409);
    }
    if (!workflow.reviewed_at) {
      throw new AppError('Alur persetujuan harus ditinjau sebelum disetujui', 409);
    }
    // Demo data and the like come from the server itself.
    if (approvalNeedsSecondPerson() && !actor.id.startsWith('system:')) {
      const { rows } = await client.query<{ own: boolean }>(
        `SELECT ${ownUploadSql('$2')} AS own FROM approval_workflows w JOIN uploads u ON u.id = w.upload_id WHERE w.id::text = $1`,
        [String(workflow.id), actor.id],
      );
      if (rows[0]?.own) throw new AppError('Anda mengunggah atau menyimpan berkas ini. Minta admin lain menyetujuinya', 409, { code: 'OWN_UPLOAD' });
    }
    await assertWorkflowPeriodUnlocked(client, workflow);

    const updatedResult = await client.query(
      `UPDATE approval_workflows
          SET status = 'approved', approved_by = $2, approved_at = NOW(), updated_at = NOW()
        WHERE id = $1
        RETURNING id::text, upload_id::text, period, status,
                  submitted_by, submitted_at, reviewed_by, reviewed_at,
                  review_notes, review_metadata, approved_by, approved_at,
                  published_by, published_at, created_at, updated_at`,
      [String(workflow.id), actor.id]
    );

    await appendTransition(client, String(workflow.id), 'approve', 'under_review', 'approved', actor);
    const approved = rowToWorkflow(updatedResult.rows[0] as ApprovalRow);
    await tellAbout(client, 'approved', approved, actor);
    return approved;
  });
}

/**
 * Figures of this upload that a later, unpublished one has already replaced:
 * visitors see them from now on, until that later upload is published as well.
 */
async function publishSupersededFigures(client: PoolClient, uploadId: string): Promise<void> {
  // Nothing an even later upload has published since may be turned back.
  const mine = (amount: string) => `
    SELECT s.region_id, s.period, s.revenue_type, s.source_raw, s.gross_amount, s.share_amount, s.net_amount, s.target_amount
      FROM staged_upload_rows s JOIN uploads u ON u.id = s.upload_id
     WHERE s.upload_id = $1::uuid AND NOT s.excluded AND s.${amount} IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM staged_upload_rows later
           JOIN uploads lu ON lu.id = later.upload_id AND lu.confirmed_at > u.confirmed_at
           JOIN approval_workflows lw ON lw.upload_id = lu.id AND lw.status = 'published'
          WHERE later.region_id = s.region_id AND later.period = s.period AND later.revenue_type = s.revenue_type
            AND NOT later.excluded AND later.${amount} IS NOT NULL
            ${amount === 'gross_amount' ? 'AND lower(later.source_raw) = lower(s.source_raw)' : ''})`;
  await client.query(
    `UPDATE payments p
        SET published_gross_amount = m.gross_amount, published_share_amount = m.share_amount, published_net_amount = m.net_amount
       FROM (${mine('gross_amount')}) m, approval_workflows w
      WHERE p.region_id = m.region_id AND p.period = m.period AND p.revenue_type = m.revenue_type AND lower(p.source) = lower(m.source_raw)
        AND w.upload_id = p.upload_id AND w.status <> 'published'`,
    [uploadId],
  );
  await client.query(
    `UPDATE revenue_targets t SET published_target = m.target_amount
       FROM (${mine('target_amount')}) m, approval_workflows w
      WHERE t.region_id = m.region_id AND t.period = m.period AND t.revenue_type = m.revenue_type
        AND w.upload_id = t.upload_id AND w.status <> 'published'`,
    [uploadId],
  );
}

export async function publishWorkflow(
  identifier: string,
  actor: ApprovalActor
): Promise<ApprovalWorkflow> {
  requireActor(actor, 'admin');

  const { deliveries, result: published } = await inTransaction(async (client) => {
    await lockSavedFigures(client);
    const workflow = await loadWorkflow(client, identifier, true);
    if (workflow.status !== 'approved') {
      throw new AppError(`Transisi persetujuan dari status ${String(workflow.status)} tidak valid`, 409);
    }
    await assertWorkflowPeriodUnlocked(client, workflow);

    return announcingChanges(client, String(workflow.upload_id), async () => {
      const updatedResult = await client.query(
        `UPDATE approval_workflows
            SET status = 'published', published_by = $2, published_at = NOW(), updated_at = NOW()
          WHERE id = $1
          RETURNING id::text, upload_id::text, period, status,
                    submitted_by, submitted_at, reviewed_by, reviewed_at,
                    review_notes, review_metadata, approved_by, approved_at,
                    published_by, published_at, created_at, updated_at`,
        [String(workflow.id), actor.id]
      );

      await publishSupersededFigures(client, String(workflow.upload_id));
      await appendTransition(client, String(workflow.id), 'publish', 'approved', 'published', actor);
      const published = rowToWorkflow(updatedResult.rows[0] as ApprovalRow);
      await tellAbout(client, 'published', published, actor);
      return published;
    });
  });
  // Publishing changes what visitors see, so the figures are rebuilt at once.
  if (await refreshRevenue()) await releaseDeliveries(deliveries);
  return published;
}

export async function getWorkflow(identifier: string): Promise<ApprovalWorkflow> {
  const result = await getPgPool().query(
    `SELECT id::text, upload_id::text, period, status,
            submitted_by, submitted_at, reviewed_by, reviewed_at,
            review_notes, review_metadata, approved_by, approved_at,
            published_by, published_at, created_at, updated_at
       FROM approval_workflows
      WHERE id::text = $1 OR upload_id::text = $1
      LIMIT 1`,
    [identifier]
  );

  if (result.rows.length === 0) {
    throw new AppError('Alur persetujuan tidak ditemukan', 404);
  }

  return rowToWorkflow(result.rows[0] as ApprovalRow);
}

function rowToListItem(row: ApprovalRow): ApprovalWorkflowListItem {
  return {
    ...rowToWorkflow(row),
    submittedByName: (row.submitted_by_name as string | null) ?? null,
    reviewedByName: (row.reviewed_by_name as string | null) ?? null,
    approvedByName: (row.approved_by_name as string | null) ?? null,
    publishedByName: (row.published_by_name as string | null) ?? null,
    ownUpload: row.own_upload === true,
    upload: {
      filename: (row.upload_filename as string | null) ?? null,
      createdBy: (row.upload_created_by as string | null) ?? null,
      rowCount: row.upload_row_count === null || row.upload_row_count === undefined ? null : Number(row.upload_row_count),
      confirmedAt: (row.upload_confirmed_at as string | null) ?? null,
    },
  };
}

/**
 * Paginated approval queue, newest activity first. `scope` is the region
 * scope filter (`buildScopeFilter` -> `scopeFilterSql`); `undefined` = no filter.
 */
export async function listWorkflows(options: ApprovalListOptions = {}): Promise<ApprovalListResult> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options.status !== undefined) {
    if (!(APPROVAL_STATUS_VALUES as readonly string[]).includes(options.status)) {
      throw new AppError('Status persetujuan tidak valid', 400);
    }
    params.push(options.status);
    conditions.push(`w.status = $${params.length}`);
  }
  const period = normalizeFiscalPeriod(options.period, false);
  if (period) {
    params.push(toDatabasePeriod(period));
    conditions.push(`w.period = $${params.length}::date`);
  }
  if (options.scope) {
    const filter = options.scope('u', params.length + 1);
    if (filter.clause) {
      params.push(...filter.params);
      conditions.push(`(${filter.clause})`);
    }
  }

  const limit = Math.min(Math.max(Math.trunc(options.limit ?? DEFAULT_PAGE_SIZE), 1), MAX_PAGE_SIZE);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  params.push(limit, offset);
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const forPage = [...params];
  const viewer = options.viewerId && approvalNeedsSecondPerson() ? `$${forPage.push(options.viewerId)}` : null;

  const result = await getPgPool().query(
    `SELECT w.id::text, w.upload_id::text, w.period, w.status,
            w.submitted_by, w.submitted_at, w.reviewed_by, w.reviewed_at,
            w.review_notes, w.review_metadata, w.approved_by, w.approved_at,
            w.published_by, w.published_at, w.created_at, w.updated_at,
            user_display_name(w.submitted_by) AS submitted_by_name, user_display_name(w.reviewed_by) AS reviewed_by_name,
            user_display_name(w.approved_by) AS approved_by_name, user_display_name(w.published_by) AS published_by_name,
            u.filename AS upload_filename, user_display_name(u.created_by) AS upload_created_by,
            u.row_count AS upload_row_count, u.confirmed_at AS upload_confirmed_at,
            ${viewer ? ownUploadSql(viewer) : 'FALSE'} AS own_upload,
            COUNT(*) OVER() AS total_count
       FROM approval_workflows w
       JOIN uploads u ON u.id = w.upload_id
       ${where}
      ORDER BY w.updated_at DESC, w.id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    forPage
  );

  const rows = result.rows as ApprovalRow[];
  let total = rows.length > 0 ? Number(rows[0].total_count) : 0;
  if (rows.length === 0 && offset > 0) {
    // Past the last page: COUNT(*) OVER() has no row to ride on.
    const countResult = await getPgPool().query(
      `SELECT COUNT(*)::int AS total
         FROM approval_workflows w
         JOIN uploads u ON u.id = w.upload_id
         ${where}`,
      params.slice(0, -2)
    );
    total = Number(countResult.rows[0]?.total ?? 0);
  }
  return { data: rows.map(rowToListItem), total };
}

export async function listFiscalPeriodLocks(): Promise<FiscalPeriodLock[]> {
  const result = await getPgPool().query(
    `SELECT period, locked_at, user_display_name(locked_by) AS locked_by, reason
       FROM fiscal_period_locks
      ORDER BY period DESC`
  );
  return (result.rows as ApprovalRow[]).map(rowToLock);
}

export async function lockFiscalPeriod(
  period: string,
  actor: ApprovalActor,
  reason?: string
): Promise<FiscalPeriodLock> {
  requireActor(actor, 'admin');
  const normalizedPeriod = normalizeFiscalPeriod(period);
  if (reason !== undefined && reason.length > 1000) {
    throw new AppError('Alasan penguncian maksimal 1000 karakter', 400);
  }

  return inTransaction(async (client) => {
    const existing = await client.query(
      `SELECT period, locked_at, locked_by, reason
         FROM fiscal_period_locks
        WHERE period = $1::date
        FOR UPDATE`,
      [toDatabasePeriod(normalizedPeriod)]
    );
    if (existing.rows.length > 0) {
      throw new AppError(`Periode ${normalizedPeriod} sudah dikunci`, 409);
    }

    const inserted = await client.query(
      `INSERT INTO fiscal_period_locks(period, locked_by, reason)
       VALUES($1::date, $2, $3)
       RETURNING period, locked_at, user_display_name(locked_by) AS locked_by, reason`,
      [toDatabasePeriod(normalizedPeriod), actor.id, reason ?? null]
    );
    await client.query(
      `INSERT INTO fiscal_period_lock_events(period, event_type, actor_id, reason)
       VALUES($1::date, 'locked', $2, $3)`,
      [toDatabasePeriod(normalizedPeriod), actor.id, reason ?? null]
    );

    return rowToLock(inserted.rows[0] as ApprovalRow);
  });
}

export async function unlockFiscalPeriod(
  period: string,
  actor: ApprovalActor,
  reason?: string
): Promise<{ period: string; unlockedBy: string; unlockedAt: string }> {
  requireActor(actor, 'admin');
  const normalizedPeriod = normalizeFiscalPeriod(period);
  if (reason !== undefined && reason.length > 1000) {
    throw new AppError('Alasan pembukaan kunci maksimal 1000 karakter', 400);
  }

  return inTransaction(async (client) => {
    const existing = await client.query(
      `SELECT period FROM fiscal_period_locks WHERE period = $1::date FOR UPDATE`,
      [toDatabasePeriod(normalizedPeriod)]
    );
    if (existing.rows.length === 0) {
      throw new AppError(`Periode ${normalizedPeriod} tidak sedang dikunci`, 404);
    }

    await client.query(`DELETE FROM fiscal_period_locks WHERE period = $1::date`, [
      toDatabasePeriod(normalizedPeriod),
    ]);
    await client.query(
      `INSERT INTO fiscal_period_lock_events(period, event_type, actor_id, reason)
       VALUES($1::date, 'unlocked', $2, $3)`,
      [toDatabasePeriod(normalizedPeriod), actor.id, reason ?? null]
    );

    return {
      period: normalizedPeriod,
      unlockedBy: actor.id,
      unlockedAt: new Date().toISOString(),
    };
  });
}

export const approvalService = {
  submitUpload,
  reviewWorkflow,
  approveWorkflow,
  publishWorkflow,
  getWorkflow,
  listWorkflows,
  listFiscalPeriodLocks,
  findLockedPeriods,
  lockFiscalPeriod,
  unlockFiscalPeriod,
  isFiscalPeriodLocked,
  assertFiscalPeriodUnlocked,
};
