import { randomUUID } from "node:crypto";

import ExcelJS from "exceljs";

import { getPgPool } from "../db/postgres";
import { processUpload } from "../jobs/upload-worker";
import { refreshRevenue } from "../services/revenue-read-model";
import { confirmUpload, getUploadRows } from "../services/upload-service";

import { withoutAuditGuard } from "./integration";

import type { ScopeActor } from "../types/approval";
import type { Job } from "bullmq";

export const operator: ScopeActor = { id: "it-operator", role: "operator" };
export const admin: ScopeActor = { id: "it-admin", role: "admin" };

export async function workbook(rows: unknown[][], sheetName = "Data"): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.addWorksheet(sheetName).addRows(rows as never[]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** Runs a file through the real worker, without the queue, and returns the upload id. */
export async function stageFile(content: Buffer, actor: ScopeActor = operator): Promise<string> {
  const uploadId = randomUUID();
  await getPgPool().query(
    `INSERT INTO uploads(id, filename, mimetype, size_bytes, hash, status, created_by) VALUES ($1::uuid, 'uji.xlsx', 'application/octet-stream', $2, $3, 'queued', $4)`,
    [uploadId, content.length, `it-${uploadId}`, actor.id]
  );
  await processUpload({ id: uploadId, data: { uploadId, buffer: content.toString("base64") } } as unknown as Job);
  return uploadId;
}

export async function stagedRows(uploadId: string, actor: ScopeActor = admin) {
  return (await getUploadRows(uploadId, 1, 200, actor)).data;
}

export async function importRows(rows: unknown[][], actor: ScopeActor = operator): Promise<string> {
  const uploadId = await stageFile(await workbook(rows), actor);
  await confirmSeen(uploadId, actor);
  return uploadId;
}

/** Confirms like someone who read every warning. */
export async function confirmSeen(uploadId: string, actor: ScopeActor = operator) {
  const { rows } = await getPgPool().query<{ id: string }>("SELECT id::text FROM upload_validation_findings WHERE upload_id = $1", [uploadId]);
  return confirmUpload(uploadId, actor, { acknowledgedWarningIds: rows.map((row) => row.id) });
}

/** Empties everything that holds revenue. Only ever run against a disposable test database. */
export async function resetRevenue(): Promise<void> {
  if (process.env.PETAKEU_INTEGRATION !== "1") throw new Error("resetRevenue is for integration tests only");
  const pool = getPgPool();
  await withoutAuditGuard(
    "TRUNCATE uploads, payments, approval_workflows, approval_workflow_events, staged_upload_rows, upload_validation_findings, revenue_targets, fiscal_period_locks, fiscal_alert_events, report_jobs CASCADE"
  );
  await pool.query("DELETE FROM fiscal_rules WHERE created_by <> 'system:migration'");
  await pool.query("UPDATE fiscal_rules SET voided = FALSE, effective_to = NULL, ended_by = NULL, ended_at = NULL, end_reason = NULL");
  await refreshRevenue();
}

export async function regionId(code: string): Promise<string> {
  const { rows } = await getPgPool().query<{ id: string }>("SELECT id::text FROM regions WHERE code_bps = $1", [code]);
  return rows[0].id;
}
