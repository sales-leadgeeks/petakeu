import { getPgPool } from '../db/postgres';
import { logger } from '../utils/logger';

export interface AuditEntryInput {
  event: string;
  action: string;
  endpoint: string;
  method: string;
  user_id?: string;
  request_id?: string;
  resource?: string;
  resource_id?: string;
  status_code?: number;
  ip_address?: string;
  user_agent?: string;
  details?: Record<string, unknown>;
}

export interface AuditLogItem {
  id: string;
  timestamp: string;
  event: string;
  request_id: string | null;
  user_id: string | null;
  user_name: string | null;
  action: string;
  resource: string | null;
  resource_id: string | null;
  endpoint: string;
  method: string;
  status_code: number | null;
  ip_address: string | null;
  user_agent: string | null;
  details: Record<string, unknown> | null;
}

export interface AuditLogQueryParams {
  userId?: string;
  event?: string;
  action?: string;
  resource?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

/** Rows cannot be removed for a year, so nobody gets to make them as long as they like. */
const LONGEST_TEXT = 500;
const LONGEST_DETAILS = 32_000;

/** PostgreSQL refuses NUL and halves of surrogate pairs, and with them the whole entry: a way to leave no trace. */
const storable = (text: string): string => text.toWellFormed().replaceAll('\0', '\uFFFD');
const short = (text: string | undefined): string | null => (text === undefined ? null : storable(text).slice(0, LONGEST_TEXT).toWellFormed());

function detailsOf(details: Record<string, unknown> | undefined): string | null {
  if (!details) return null;
  const clean = JSON.stringify(details, (_key, value: unknown) => {
    if (typeof value === 'string') return storable(value);
    // Names of parameters come from outside as well.
    if (value && typeof value === 'object' && !Array.isArray(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [storable(key), item]));
    return value;
  });
  return clean.length <= LONGEST_DETAILS ? clean : JSON.stringify({ shortened: clean.slice(0, LONGEST_DETAILS / 2).toWellFormed() });
}

export async function logAudit(entry: AuditEntryInput): Promise<void> {
  try {
    const pool = getPgPool();
    const sql = `
      INSERT INTO audit_logs (
        event, action, endpoint, method, user_id, request_id,
        resource, resource_id, status_code, ip_address, user_agent, details
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    `;
    await pool.query(sql, [
      short(entry.event),
      entry.action,
      short(entry.endpoint),
      entry.method,
      entry.user_id ?? null,
      entry.request_id ?? null,
      entry.resource ?? null,
      short(entry.resource_id),
      entry.status_code ?? null,
      entry.ip_address ?? null,
      short(entry.user_agent),
      detailsOf(entry.details),
    ]);
  } catch (err) {
    logger.error({ err, entry }, '[audit] Failed to write audit log');
  }
}

export type AuditLogFilters = Omit<AuditLogQueryParams, 'limit' | 'offset'>;

/** Hard cap on rows written by the audit-log Excel export. */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;

export interface AuditWhere {
  /** `WHERE ...` clause (empty string when no filter is set). */
  clause: string;
  values: (string | number)[];
}

/**
 * Builds the shared audit-log filter clause. Columns are table-qualified so
 * the clause stays unambiguous next to output aliases and subselects.
 */
export function buildAuditWhere(params: AuditLogFilters): AuditWhere {
  const conditions: string[] = [];
  const values: (string | number)[] = [];

  const add = (sql: (placeholder: string) => string, value: string) => {
    values.push(value);
    conditions.push(sql(`$${values.length}`));
  };

  if (params.userId) add((p) => `audit_logs.user_id = ${p}`, params.userId);
  // Part of a word is enough: who looks for sign-ins does not know that the event is called auth.login_failed.
  for (const column of ['event', 'action', 'resource'] as const) {
    if (params[column]) add((p) => `position(lower(${p}) in lower(audit_logs.${column})) > 0`, params[column]);
  }
  if (params.from) add((p) => `audit_logs.timestamp >= ${p}`, params.from);
  if (params.to) add((p) => `audit_logs.timestamp <= ${p}`, params.to);

  return {
    clause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    values,
  };
}

/** `timestamp_utc`: an output column named `timestamp` would replace the table's in ORDER BY. */
const AUDIT_COLUMNS = `
  audit_logs.id::text AS id,
  to_char(audit_logs.timestamp AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp_utc,
  audit_logs.event, audit_logs.request_id, audit_logs.user_id,
  COALESCE(accounts.name, CASE WHEN audit_logs.user_id LIKE 'system:%' THEN 'Sistem' ELSE audit_logs.user_id END) AS user_name,
  audit_logs.action, audit_logs.resource, audit_logs.resource_id, audit_logs.endpoint, audit_logs.method,
  audit_logs.status_code, audit_logs.ip_address, audit_logs.user_agent, audit_logs.details`;
/** A join, not `user_display_name`: calling that for every row takes far longer on a large export. */
const AUDIT_FROM = 'FROM audit_logs LEFT JOIN users accounts ON accounts.id::text = audit_logs.user_id';

type AuditLogRow = Omit<AuditLogItem, 'timestamp'> & { timestamp_utc: string };

const toItem = ({ timestamp_utc, ...row }: AuditLogRow): AuditLogItem => ({ ...row, timestamp: timestamp_utc });

export async function getAuditLogs(params: AuditLogQueryParams = {}): Promise<{ data: AuditLogItem[]; total: number }> {
  const pool = getPgPool();
  const { clause: whereClause, values } = buildAuditWhere(params);
  let idx = values.length + 1;

  const countSql = `SELECT COUNT(*) AS total FROM audit_logs ${whereClause}`;
  const countRes = await pool.query(countSql, values);
  const total = Number(countRes.rows[0]?.total ?? 0);

  const limit = params.limit ?? 50;
  const offset = params.offset ?? 0;

  const dataSql = `
    SELECT ${AUDIT_COLUMNS} ${AUDIT_FROM}
    ${whereClause}
    ORDER BY audit_logs.timestamp DESC, audit_logs.id DESC
    LIMIT $${idx++} OFFSET $${idx++}
  `;
  const { rows } = await pool.query(dataSql, [...values, limit, offset]);

  return { data: (rows as AuditLogRow[]).map(toItem), total };
}

/**
 * Yields audit rows newest-first in `(timestamp DESC, id DESC)` order, one
 * keyset-paged query per batch. The cursor is the previous batch's last id;
 * its timestamp is re-read through a subselect so microsecond precision is
 * preserved (a JS Date cursor would truncate to milliseconds and skip rows).
 */
export async function* iterateAuditLogs(
  params: AuditLogFilters,
  options: { batchSize?: number; maxRows: number },
): AsyncGenerator<AuditLogItem> {
  const batchSize = Math.max(1, options.batchSize ?? 1000);
  const maxRows = Math.max(0, options.maxRows);
  const pool = getPgPool();
  const where = buildAuditWhere(params);

  let yielded = 0;
  let cursor: string | null = null;

  while (yielded < maxRows) {
    const values: (string | number)[] = [...where.values];
    let whereSql = where.clause;
    if (cursor !== null) {
      values.push(cursor);
      const c = `$${values.length}`;
      const keyset = `(audit_logs.timestamp, audit_logs.id) < ((SELECT a.timestamp FROM audit_logs a WHERE a.id = ${c}::uuid), ${c}::uuid)`;
      whereSql = whereSql ? `${whereSql} AND ${keyset}` : `WHERE ${keyset}`;
    }
    const limit = Math.min(batchSize, maxRows - yielded);
    values.push(limit);

    const sql = `
      SELECT ${AUDIT_COLUMNS} ${AUDIT_FROM}
      ${whereSql}
      ORDER BY audit_logs.timestamp DESC, audit_logs.id DESC
      LIMIT $${values.length}
    `;
    const { rows } = await pool.query<AuditLogRow>(sql, values);

    for (const row of rows) {
      yielded += 1;
      yield toItem(row);
    }

    if (rows.length < limit) return;
    cursor = rows[rows.length - 1].id;
  }
}

export const auditService = { logAudit, getAuditLogs, iterateAuditLogs };
