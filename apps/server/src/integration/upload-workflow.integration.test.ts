import { randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const enqueueAlertEvaluation = vi.hoisted(() => vi.fn());
vi.mock("../jobs/alert-evaluation-queue", async (original) => ({ ...(await original<object>()), enqueueAlertEvaluation }));

import { getPgPool } from "../db/postgres";
import { closeQueues, getQueue } from "../jobs/queues";
import { loadReportData } from "../reports/report-data";
import { writeExcelReport } from "../reports/report-excel";
import { layoutOfType } from "../reports/report-layout";
import { analyticsService } from "../services/analytics-service";
import { submitUpload } from "../services/approval-service";
import { createRule, endRule, listRules, previewRule } from "../services/fiscal-rule-service";
import { initStorage, storeUploadObject } from "../services/storage-service";
import { readUploadFile } from "../services/upload-file";
import { parseUploadSheets } from "../services/upload-layout";
import { cancelUpload, confirmUpload, createRegionAlias, enqueueUpload, getUpload, requeueLostUploads, updateUploadRow } from "../services/upload-service";
import { buildUploadTemplate } from "../services/upload-template";
import { createApp } from "../server";
import { closeIntegrationClients, closeServer, listenApp, probeIntegrationInfrastructure, removeTestAccounts, testAccount, type IntegrationGate } from "../test-utils/integration";
import { admin, confirmSeen, importRows, operator, regionId, resetRevenue, stageFile, stagedRows, workOn, workbook } from "../test-utils/revenue-fixtures";

import type { ScopeActor } from "../types/approval";
import type { FiscalRuleInput } from "../types/fiscal-rule";

const HEADER = ["Kode BPS", "Wilayah", "Periode", "Jenis", "Nominal", "Bagi Hasil", "Target", "Sumber"];
/** Amounts below are in millions: a file with a few hundred rupiah earns a warning about its unit. */
const MILLION = 1_000_000;
const millions = (value: unknown) => (typeof value === "number" ? value * MILLION : value);
/** Official names by code, so rows look like real ones; a code alone earns a warning. */
const names = new Map<string, string>();
const line = (code: string, period: string, gross: unknown, extra: { type?: string; share?: unknown; target?: unknown; source?: string } = {}) =>
  [code, names.get(code) ?? "", period, extra.type ?? "", millions(gross), millions(extra.share) ?? "", millions(extra.target) ?? "", extra.source ?? "PAD"];
const stage = async (rows: unknown[][], actor: ScopeActor = operator) => stageFile(await workbook([HEADER, ...rows]), actor);
const payments = async () =>
  (await getPgPool().query(
    `SELECT r.code_bps AS code, to_char(p.period, 'YYYY-MM') AS period, p.revenue_type AS type, p.gross_amount::float8 / ${MILLION} AS gross, p.share_amount::float8 / ${MILLION} AS share, rule.rate::float8 AS rate
       FROM payments p JOIN regions r ON r.id = p.region_id LEFT JOIN fiscal_rules rule ON rule.id = p.fiscal_rule_id ORDER BY r.code_bps, p.period, p.revenue_type`
  )).rows;
const codesOf = async (uploadId: string) => (await stagedRows(uploadId)).map((row) => row.findings.map((finding) => finding.code));

const jatimOperator: ScopeActor = { id: "it-op-jatim", role: "operator" };
const SURABAYA = "3578";
const MALANG = "3507";
const BANDUNG = "3273";

describe("upload workflow", () => {
  let gate: IntegrationGate = { available: false };
  beforeAll(async () => {
    gate = await probeIntegrationInfrastructure();
    if (!gate.available) return;
    await initStorage();
    const { rows } = await getPgPool().query<{ code_bps: string; name: string }>("SELECT code_bps, name FROM regions WHERE level = 2");
    for (const row of rows) names.set(row.code_bps, row.name);
  });
  beforeEach(async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    enqueueAlertEvaluation.mockReset().mockResolvedValue(undefined);
    await resetRevenue();
    await getPgPool().query("DELETE FROM user_region_scopes WHERE user_sub LIKE 'it-%'");
    await getPgPool().query("INSERT INTO user_region_scopes(user_sub, region_id, created_by) VALUES ($1, $2, 'it')", [jatimOperator.id, await regionId("35")]);
  });
  afterAll(async () => {
    if (gate.available) {
      await getPgPool().query("DELETE FROM user_region_scopes WHERE user_sub LIKE 'it-%'");
      await resetRevenue();
    }
    await closeQueues();
    await closeIntegrationClients();
  });

  it("stages and validates 500 rows in well under three seconds", async () => {
    const { rows } = await getPgPool().query<{ code_bps: string }>("SELECT code_bps FROM regions WHERE level = 2 ORDER BY code_bps LIMIT 500");
    const file = await workbook([HEADER, ...rows.map((row, index) => line(row.code_bps, "2026-01", `Rp ${(index + 1).toLocaleString("id-ID")}.000.000`))]);
    const started = performance.now();
    const uploadId = await stageFile(file);
    const elapsed = performance.now() - started;
    console.info(`[import] 500 rows staged in ${Math.round(elapsed)} ms`);
    const { rows: [upload] } = await getPgPool().query("SELECT status, valid_row_count, error_count FROM uploads WHERE id = $1", [uploadId]);
    expect(upload).toEqual({ status: "awaiting_confirmation", valid_row_count: 500, error_count: 0 });
    expect(elapsed).toBeLessThan(3_000);
  });

  it("saves several revenue types for one region and month, with targets per type", async () => {
    await importRows([HEADER, line("3319", "2026-01", 100, { type: "PKB", target: 500 }), line("3319", "2026-01", 200, { type: "BPHTB", target: 700 }), line("3319", "2026-01", 300, { type: "Setoran" })]);
    expect(await payments()).toMatchObject([{ type: "bphtb", gross: 200 }, { type: "pkb", gross: 100 }, { type: "setoran", gross: 300 }]);
    const { rows } = await getPgPool().query("SELECT revenue_type, target::float8 FROM revenue_targets ORDER BY revenue_type");
    expect(rows).toEqual([{ revenue_type: "bphtb", target: 700 * MILLION }, { revenue_type: "pkb", target: 500 * MILLION }]);
  });

  it("replaces figures for the same region, month, type and source instead of adding them", async () => {
    await importRows([HEADER, line("3319", "2026-01", 100)]);
    const second = await stage([line("3319", "2026-01", 250)]);
    expect(await codesOf(second)).toEqual([["duplicate_overwrite"]]);
    await expect(confirmUpload(second, operator)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("peringatan") });
    await confirmSeen(second);
    expect(await payments()).toMatchObject([{ gross: 250 }]);
  });

  it("offers a template that is valid, empty, and names every region", async () => {
    const template = await buildUploadTemplate();
    const uploadId = await stageFile(template);
    const { rows: [upload] } = await getPgPool().query("SELECT status, errors->0->>'message' AS message FROM uploads WHERE id = $1", [uploadId]);
    // An untouched template must not import sample figures.
    expect(upload).toEqual({ status: "failed", message: "Berkas tidak berisi baris data." });
    const sheets = await readUploadFile(template);
    expect(sheets.find((sheet) => sheet.name === "Daftar Wilayah")!.rows).toHaveLength(515);
    sheets[0].rows.push(["3319", "Kabupaten Kudus", "2026-01", "PKB", 10, null, null, 20, "PAD"]);
    expect(parseUploadSheets(sheets)).toMatchObject([{ codeBpsRaw: "3319", revenueTypeRaw: "PKB", grossRaw: 10, targetRaw: 20, sourceRaw: "PAD" }]);
  });

  it("clears an amount or name that the operator empties", async () => {
    const uploadId = await stage([line("3319", "2026-01", 100, { target: 500 })]);
    const [row] = await stagedRows(uploadId);
    const cleared = await updateUploadRow(uploadId, row.id, { grossAmount: null, targetAmount: null }, operator);
    expect(cleared).toMatchObject({ grossAmount: null, targetAmount: null });
    expect(cleared.findings.map((finding) => finding.code)).toEqual(["missing_amount"]);
  });

  it("accepts a saved file again, to apply a new rule or restore figures", async () => {
    const buffer = await workbook([HEADER, line("3319", "2026-01", 100)]);
    const request = { filename: "a.xlsx", mimetype: "application/octet-stream", buffer, size: buffer.length, actor: operator };
    const first = await enqueueUpload(request);
    await workOn(first.uploadId);
    await confirmSeen(first.uploadId);
    await createRule({ revenueType: null, regionId: null, rate: 0.2, effectiveFrom: "2026-01", effectiveTo: null, reason: "Perda baru" }, "it-admin");
    const again = await enqueueUpload(request);
    expect(again).toMatchObject({ alreadyUploaded: false });
    await workOn(again.uploadId);
    expect(await codesOf(again.uploadId)).toEqual([["duplicate_overwrite"]]);
    await confirmSeen(again.uploadId);
    expect(await payments()).toMatchObject([{ gross: 100, share: 20, rate: 0.2 }]);
  });

  it("gives the file back as it was sent, to those who may see all of it", async () => {
    const content = await workbook([HEADER, line(SURABAYA, "2026-01", 5), line(BANDUNG, "2026-01", 7)]);
    const scoped = (id: string): ScopeActor => ({ id, role: "operator" });
    const [sender, colleague] = [await testAccount("operator", "Pengirim", [SURABAYA]), await testAccount("operator", "Rekan", [SURABAYA])];
    const { uploadId } = await enqueueUpload({ filename: 'Setoran "akhir" März.xlsx', mimetype: "text/html", buffer: content, size: content.length, actor: scoped(sender.id) });
    await workOn(uploadId);
    expect([await getUpload(uploadId, scoped(sender.id)), await getUpload(uploadId, admin)]).toMatchObject([{ fileAvailable: true }, { fileAvailable: true }]);
    // Every row that was read is about the colleague's region, but the file may say more than its rows.
    const other = await stage([line(SURABAYA, "2026-02", 5)], admin);
    expect(await getUpload(other, scoped(colleague.id))).toMatchObject({ fileAvailable: false });
    const app = await listenApp(await createApp());
    try {
      const get = (header: string, id = uploadId) => fetch(`${app.baseUrl}/api/uploads/${id}/file`, { headers: { Authorization: header } });
      const answer = await get(sender.header);
      expect(Buffer.from(await answer.arrayBuffer()).equals(content)).toBe(true);
      // A name that the sender made up must not reach the browser as a page.
      expect(answer.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
      expect(answer.headers.get("content-disposition")).toBe(`attachment; filename="Setoran \\"akhir\\" M?rz.xlsx"; filename*=UTF-8''Setoran%20%22akhir%22%20M%C3%A4rz.xlsx`);
      expect([(await get(colleague.header)).status, (await get(colleague.header, other)).status]).toEqual([404, 404]);
      const { rows } = await getPgPool().query("SELECT user_id FROM audit_logs WHERE event = 'upload.downloaded' AND resource_id = $1", [uploadId]);
      expect(rows).toEqual([{ user_id: sender.id }]);
    } finally {
      await closeServer(app.server);
      await removeTestAccounts();
    }
  });

  it("lets a cancelled file be uploaded again but not the same file twice", async () => {
    const buffer = await workbook([HEADER, line("3319", "2026-01", 100)]);
    const request = { filename: "a.xlsx", mimetype: "application/octet-stream", buffer, size: buffer.length, actor: operator };
    const first = await enqueueUpload(request);
    await expect(enqueueUpload(request)).resolves.toMatchObject({ uploadId: first.uploadId, alreadyUploaded: true });
    await cancelUpload(first.uploadId, operator);
    const second = await enqueueUpload(request);
    expect(second.uploadId).not.toBe(first.uploadId);
    await expect(enqueueUpload({ ...request, filename: "a.xlsx", buffer: Buffer.from("%PDF-1.7\0") })).rejects.toMatchObject({ statusCode: 400 });
  });

  it("never turns a row without an amount into a payment of zero", async () => {
    await importRows([HEADER, line("3319", "2026-01", ""), line("3320", "2026-01", 0)]);
    expect(await payments()).toMatchObject([{ code: "3320", gross: 0 }]);
  });

  it("lets the operator drop a duplicate row, which clears the error on the other one's behalf", async () => {
    const uploadId = await stage([line("3319", "2026-01", 100), line("3319", "2026-01", 900), line("3320", "2026-01", 5)]);
    expect(await codesOf(uploadId)).toEqual([[], ["duplicate_in_file"], []]);
    const [first] = await stagedRows(uploadId);
    // Dropping the first row makes the second one valid without touching it.
    await updateUploadRow(uploadId, first.id, { excluded: true }, operator);
    expect(await codesOf(uploadId)).toEqual([[], [], []]);
    await confirmUpload(uploadId, operator);
    expect(await payments()).toMatchObject([{ code: "3319", gross: 900 }, { code: "3320", gross: 5 }]);
  });

  it("keeps an unreadable amount an error until it is corrected, whatever else is edited", async () => {
    const uploadId = await stage([["", "Kudus", "2026-01", "", "sejuta", "", "", "PAD"]]);
    const [row] = await stagedRows(uploadId);
    expect(row.findings.map((finding) => finding.code)).toEqual(["invalid_number"]);
    const edited = await updateUploadRow(uploadId, row.id, { source: "Bapenda" }, operator);
    expect(edited.findings.map((finding) => finding.code)).toEqual(["invalid_number"]);
    const fixed = await updateUploadRow(uploadId, row.id, { grossAmount: 1_000_000 }, operator, edited.revision);
    expect(fixed).toMatchObject({ grossAmount: 1_000_000, shareAmount: 150_000, netAmount: 850_000, findings: [], revision: 3 });
    await expect(updateUploadRow(uploadId, row.id, { grossAmount: 1 }, operator, 1)).rejects.toMatchObject({ statusCode: 409 });
  });

  it("replaces a wrong code when the name is corrected", async () => {
    const uploadId = await stage([["3320", "Kudus", "2026-01", "", MILLION, "", "", "PAD"]]);
    const [row] = await stagedRows(uploadId);
    expect(row.findings.map((finding) => finding.code)).toEqual(["code_name_mismatch"]);
    await expect(updateUploadRow(uploadId, row.id, { region: "Kabupaten Kudus" }, operator)).resolves.toMatchObject({ regionCode: "3319", findings: [] });
  });

  it("asks for another look when the data changed after the file was checked", async () => {
    const mine = await stage([line("3319", "2026-01", 100), line("3320", "2026-01", 100)]);
    expect(await codesOf(mine)).toEqual([[], []]);
    await importRows([HEADER, line("3319", "2026-01", 777)], admin);

    // Without this check the other file's 777 would be overwritten without a word.
    await expect(confirmUpload(mine, operator)).rejects.toMatchObject({ statusCode: 409, details: { code: "UPLOAD_OUTDATED", rows: 1 } });
    expect(await payments()).toMatchObject([{ gross: 777 }]);
    expect(await codesOf(mine)).toEqual([["duplicate_overwrite"], []]);
    await confirmSeen(mine);
    expect(await payments()).toMatchObject([{ gross: 100 }, { gross: 100 }]);
  });

  it("lets two people save the same figure at once without either overwriting the other unseen", async () => {
    const [first, second] = [await stage([line("3319", "2026-01", 100)]), await stage([line("3319", "2026-01", 777)])];
    const results = await Promise.allSettled([confirmUpload(first, operator), confirmUpload(second, admin)]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { details: { code: "UPLOAD_OUTDATED" } } });
    expect(await payments()).toHaveLength(1);
  });

  it("queues parallel edits and a confirmation instead of failing on a deadlock", async () => {
    const uploadId = await stage([line("3319", "2026-01", 1), line("3320", "2026-01", 2), line("3321", "2026-01", 3)]);
    const rows = await stagedRows(uploadId);
    for (let round = 0; round < 5; round += 1) {
      await Promise.all(rows.map((row) => updateUploadRow(uploadId, row.id, { grossAmount: (round + 10) * MILLION }, operator)));
    }
    const [edit, confirm] = await Promise.allSettled([updateUploadRow(uploadId, rows[0].id, { grossAmount: 50 * MILLION }, operator), confirmUpload(uploadId, operator)]);
    expect(confirm.status).toBe("fulfilled");
    // Whoever came first: the edit counts, or it is refused because the data was saved.
    if (edit.status === "rejected") expect(edit.reason).toMatchObject({ statusCode: 409 });
    expect((await payments())[0].gross).toBe(edit.status === "fulfilled" ? 50 : 14);
  });

  it("closes rows for editing once saved, so a reviewer sees what will be published", async () => {
    const uploadId = await stage([line("3319", "2026-01", 100)]);
    const [row] = await stagedRows(uploadId);
    await confirmUpload(uploadId, operator);
    await expect(updateUploadRow(uploadId, row.id, { grossAmount: 999 }, admin)).rejects.toMatchObject({ statusCode: 409 });
    expect((await stagedRows(uploadId))[0].grossAmount).toBe(100 * MILLION);
  });

  it("submits the month that was saved, even when the file also held unchanged or empty months", async () => {
    await importRows([HEADER, line("3319", "2026-01", 100)]);
    const uploadId = await importRows([HEADER, line("3319", "2026-01", 100), line("3319", "2026-02", 200)]);
    await expect(submitUpload(uploadId, { ...operator, role: "operator" })).resolves.toMatchObject({ period: "2026-02", status: "under_review" });
  });

  it("does not bring back an upload that is cancelled while its file is being read", async () => {
    const uploadId = randomUUID();
    await storeUploadObject(`${uploadId}.uji`, await workbook([HEADER, line("3319", "2026-01", 100)]), "x");
    await getPgPool().query(
      "INSERT INTO uploads(id, filename, mimetype, size_bytes, hash, status, created_by, storage_path) VALUES ($1::uuid, 'uji.xlsx', 'x', 1, $2, 'queued', $3, $4)",
      [uploadId, uploadId, operator.id, `${uploadId}.uji`]
    );
    const cancelled = (async () => {
      for (;;) {
        const { rows } = await getPgPool().query("SELECT status FROM uploads WHERE id = $1", [uploadId]);
        if (rows[0].status !== "queued") return cancelUpload(uploadId, operator);
      }
    })();
    await Promise.all([workOn(uploadId), cancelled.catch(() => undefined)]);
    const { rows } = await getPgPool().query("SELECT status, cancelled_at IS NOT NULL AS was_cancelled FROM uploads WHERE id = $1", [uploadId]);
    if (rows[0].was_cancelled) expect(rows[0].status).toBe("cancelled");
  });

  it("finds files that wait in the database but not in the queue, and reports one that is gone", async () => {
    const [lost, gone] = [randomUUID(), randomUUID()];
    await storeUploadObject(`${lost}.uji`, await workbook([HEADER, line("3319", "2026-01", 100)]), "x");
    for (const id of [lost, gone]) {
      await getPgPool().query(
        "INSERT INTO uploads(id, filename, mimetype, size_bytes, hash, status, created_by, storage_path, updated_at) VALUES ($1::uuid, 'uji.xlsx', 'x', 1, $2, 'queued', $3, $4, NOW() - INTERVAL '6 minutes')",
        [id, id, operator.id, `${id}.uji`]
      );
    }
    expect(await requeueLostUploads()).toBe(2);
    // They wait in the queue now, so nothing is lost the next time.
    expect(await requeueLostUploads()).toBe(0);
    for (const id of [lost, gone]) await (await getQueue("uploads").getJob(id))!.remove();
    await workOn(lost);
    await workOn(gone);
    const { rows } = await getPgPool().query("SELECT status, errors->0->>'message' AS message FROM uploads WHERE id = ANY($1::uuid[]) ORDER BY status", [[lost, gone]]);
    expect(rows).toEqual([{ status: "awaiting_confirmation", message: null }, { status: "failed", message: "Berkas aslinya tidak ditemukan lagi. Unggah ulang berkasnya." }]);
  });

  it("imports its own export without touching targets that were changed in between", async () => {
    await importRows([HEADER, line("3319", "2026-01", 100, { target: 1000 })]);
    await analyticsService.registerTarget({ regionId: await regionId("3319"), period: "2026-01", revenueType: "setoran", target: 5000 }, { ...admin, role: "admin" });
    const target = async () => (await getPgPool().query("SELECT target::float8 FROM revenue_targets")).rows;

    const stream = new PassThrough();
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    await writeExcelReport(await loadReportData({ from: "2026-01", to: "2026-01", amountBasis: "gross", rankingCriterion: "total" }), layoutOfType("full"), stream);
    const again = await stageFile(Buffer.concat(chunks));
    expect(await stagedRows(again)).toMatchObject([{ unchanged: true, targetAmount: 5000, findings: [] }]);
    await confirmUpload(again, operator);
    expect(await target()).toEqual([{ target: 5000 }]);

    // A different target is a change the operator must see first.
    const other = await stage([line("3319", "2026-01", 100, { target: 1 })]);
    expect(await codesOf(other)).toEqual([["target_overwrite"]]);
    await expect(confirmUpload(other, operator)).rejects.toMatchObject({ statusCode: 409 });
    expect(await target()).toEqual([{ target: 5000 }]);
  });

  it("refuses a period locked after staging and leaves locked figures alone", async () => {
    const uploadId = await stage([line("3319", "2026-01", 100)]);
    await getPgPool().query("INSERT INTO fiscal_period_locks(period, locked_by) VALUES ('2026-01-01', 'it')");
    await expect(confirmUpload(uploadId, operator)).rejects.toMatchObject({
      statusCode: 409, message: "Periode 2026-01 telah dikunci oleh admin; unggahan tidak dapat dikonfirmasi.", details: { lockedPeriods: ["2026-01"] }
    });
    expect(await payments()).toEqual([]);
  });

  it("closes every way to change a locked month in the database itself", async () => {
    await importRows([HEADER, line("3319", "2026-01", 100), line("3319", "2026-02", 200)]);
    await getPgPool().query("INSERT INTO fiscal_period_locks(period, locked_by) VALUES ('2026-01-01', 'it')");
    for (const statement of [
      "UPDATE payments SET share_amount = 1 WHERE period = '2026-01-01'",
      "UPDATE payments SET period = '2026-03-01' WHERE period = '2026-01-01'",
      "UPDATE payments SET period = '2026-01-01' WHERE period = '2026-02-01'",
      "DELETE FROM payments WHERE period = '2026-01-01'"
    ]) {
      await expect(getPgPool().query(statement), statement).rejects.toThrow(/2026-01 is locked/);
    }
    await expect(getPgPool().query("DELETE FROM payments WHERE period = '2026-02-01'")).resolves.toBeDefined();
  });

  it("evaluates alerts for the saved months and the six whose scores they count in, up to now, and survives a queue outage", async () => {
    await importRows([HEADER, line("3319", "2026-01", 1), line("3320", "2026-01", 1), line("3319", "2099-01", 1)]);
    expect(enqueueAlertEvaluation.mock.calls.flat()).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07"]);
    enqueueAlertEvaluation.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    await expect(importRows([HEADER, line("3321", "2026-01", 1)])).resolves.toBeDefined();
  });

  describe("region scope", () => {
    it("never saves a region outside the operator's scope, even when an administrator puts it back in", async () => {
      const uploadId = await stage([line(SURABAYA, "2026-01", 1), line(BANDUNG, "2026-01", 1)], jatimOperator);
      const outside = (await stagedRows(uploadId)).find((row) => row.excluded)!;
      expect(outside.regionName).toBe("Kota Bandung");
      await updateUploadRow(uploadId, outside.id, { excluded: false }, admin);
      await expect(confirmUpload(uploadId, jatimOperator)).rejects.toMatchObject({
        statusCode: 403, message: "Anda tidak memiliki akses untuk wilayah: Kota Bandung", details: { code: "REGION_SCOPE", regionIds: [await regionId(BANDUNG)] }
      });
      expect(await payments()).toEqual([]);
    });

    it("accepts every region of the operator's province", async () => {
      await confirmUpload(await stage([line(SURABAYA, "2026-01", 1), line(MALANG, "2026-01", 1)], jatimOperator), jatimOperator);
      expect(await payments()).toHaveLength(2);
    });

    it("lets the operator leave out what others are responsible for, and submit the rest", async () => {
      const uploadId = await stage([line(SURABAYA, "2026-01", 5000), line(BANDUNG, "2026-01", 6000), ["", "Kota Entah", "2026-01", "", 7e9, "", "", "PAD"]], jatimOperator);
      const rows = await stagedRows(uploadId);
      await expect(updateUploadRow(uploadId, rows[1].id, { grossAmount: 1 }, jatimOperator)).rejects.toMatchObject({ statusCode: 403 });
      await expect(updateUploadRow(uploadId, rows[1].id, { excluded: true, grossAmount: 1 }, jatimOperator)).rejects.toMatchObject({ statusCode: 403 });
      for (const row of rows.slice(1)) await updateUploadRow(uploadId, row.id, { excluded: true }, jatimOperator);
      await confirmSeen(uploadId, jatimOperator);
      await expect(submitUpload(uploadId, { ...jatimOperator, role: "operator" })).resolves.toMatchObject({ status: "under_review" });
      expect((await payments()).map((row) => row.code)).toEqual([SURABAYA]);
    });

    it("keeps names that apply to everyone out of the hands of one region", async () => {
      const alias = { alias: "Pemkot Percobaan", regionId: await regionId(MALANG) };
      await expect(createRegionAlias(alias, jatimOperator)).rejects.toMatchObject({ statusCode: 403 });
      await getPgPool().query("DELETE FROM region_aliases WHERE created_by LIKE 'it-%'");
      await expect(createRegionAlias(alias, operator)).resolves.toMatchObject({ alias: "Pemkot Percobaan" });
      await getPgPool().query("DELETE FROM region_aliases WHERE created_by LIKE 'it-%'");
    });

    it("tells someone that the file is with a colleague, instead of showing nothing", async () => {
      const jatengOperator: ScopeActor = { id: "it-op-jateng", role: "operator" };
      await getPgPool().query("INSERT INTO user_region_scopes(user_sub, region_id, created_by) VALUES ($1, $2, 'it')", [jatengOperator.id, await regionId("33")]);
      const buffer = await workbook([HEADER, line(SURABAYA, "2026-01", 5000)]);
      const send = (actor: ScopeActor) => enqueueUpload({ filename: "sama.xlsx", mimetype: "application/octet-stream", size: buffer.length, buffer, actor });
      const both = await Promise.all([send(jatimOperator), send(jatimOperator), send(jatimOperator)]);
      expect(new Set(both.map((result) => result.uploadId)).size).toBe(1);
      await expect(send(jatengOperator)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/pengguna lain/) });
      await expect(send(admin)).resolves.toMatchObject({ uploadId: both[0].uploadId, alreadyUploaded: true });
    });

    it("does not restrict admins or operators without scope rows", async () => {
      await confirmUpload(await stage([line(BANDUNG, "2026-01", 1)], admin), admin);
      await confirmUpload(await stage([line(BANDUNG, "2026-02", 1)]), operator);
      expect(await payments()).toHaveLength(2);
    });

    it("allows correcting an unknown region, but only to one inside the scope", async () => {
      const uploadId = await stage([["", "Entah", "2026-01", "", 1, "", "", "PAD"]], jatimOperator);
      const [row] = await stagedRows(uploadId, jatimOperator);
      await expect(updateUploadRow(uploadId, row.id, { codeBps: BANDUNG }, jatimOperator)).rejects.toMatchObject({ statusCode: 403, details: { code: "REGION_SCOPE" } });
      await expect(updateUploadRow(uploadId, row.id, { codeBps: "9999" }, jatimOperator)).rejects.toMatchObject({ statusCode: 403 });
      // Rejected edits leave no trace.
      expect((await stagedRows(uploadId))[0]).toMatchObject({ revision: 1, codeBpsRaw: null });
      await expect(updateUploadRow(uploadId, row.id, { codeBps: SURABAYA, region: "" }, jatimOperator)).resolves.toMatchObject({ regionCode: SURABAYA });
    });
  });

  describe("fiscal rules", () => {
    const input = (overrides: Partial<FiscalRuleInput> = {}): FiscalRuleInput => ({
      revenueType: null, regionId: null, rate: 0.2, effectiveFrom: "2026-03", effectiveTo: null, reason: "Perda baru", ...overrides
    });

    it("start with the national 15% and keep past months on the rule they were computed with", async () => {
      await importRows([HEADER, line("3319", "2026-02", 1000)]);
      const { rule, superseded } = await createRule(input(), "it-admin");
      expect(rule).toMatchObject({ rate: 0.2, version: 2, effectiveFrom: "2026-03", effectiveTo: null });
      expect(superseded).toMatchObject({ rate: 0.15, version: 1 });
      expect((await listRules()).map((item) => [item.version, item.rate, item.effectiveTo])).toEqual([[2, 0.2, null], [1, 0.15, "2026-02"]]);

      await importRows([HEADER, line("3319", "2026-03", 1000), line("3320", "2026-02", 1000)]);
      expect(await payments()).toMatchObject([
        { period: "2026-02", share: 150, rate: 0.15 }, { period: "2026-03", share: 200, rate: 0.2 }, { code: "3320", period: "2026-02", share: 150, rate: 0.15 }
      ]);
    });

    it("prefer the region, then its province, then the type", async () => {
      await createRule(input({ rate: 0.3, revenueType: "pkb" }), "it-admin");
      await createRule(input({ rate: 0.1, regionId: await regionId("33") }), "it-admin");
      await createRule(input({ rate: 0.05, regionId: await regionId("3319") }), "it-admin");
      await importRows([HEADER, line("3319", "2026-03", 1000, { type: "PKB" }), line("3320", "2026-03", 1000, { type: "PKB" }), line("5171", "2026-03", 1000, { type: "PKB" }), line("5171", "2026-03", 1000, { type: "Setoran" })]);
      expect((await payments()).map((row) => row.share)).toEqual([50, 100, 300, 150]);
    });

    it("reject overlaps and protect the national rule", async () => {
      await createRule(input({ regionId: await regionId("33"), effectiveFrom: "2026-05", effectiveTo: "2026-08" }), "it-admin");
      await expect(createRule(input({ regionId: await regionId("33"), effectiveFrom: "2026-01", effectiveTo: "2026-06" }), "it-admin")).rejects.toMatchObject({ statusCode: 409 });
      await expect(createRule(input({ regionId: await regionId("33"), effectiveFrom: "2026-09" }), "it-admin")).resolves.toMatchObject({ superseded: null });
      const national = (await listRules()).find((rule) => rule.regionId === null && rule.revenueType === null)!;
      await expect(endRule(national.id, "2026-05", "tidak dipakai", "it-admin")).rejects.toMatchObject({ statusCode: 409 });
      const open = (await listRules()).find((rule) => rule.regionId !== null && rule.effectiveTo === null)!;
      await expect(endRule(open.id, "2026-12", "Kembali ke nasional", "it-admin")).resolves.toMatchObject({ effectiveTo: "2026-12", endReason: "Kembali ke nasional" });
    });

    it("can be corrected in the month they start, keeping the mistake on record", async () => {
      const kudus = await regionId("3319");
      const wrong = await createRule(input({ regionId: kudus, rate: 0.5 }), "it-admin");
      const { rule, superseded } = await createRule(input({ regionId: kudus, rate: 0.12 }), "it-admin");
      expect(superseded).toMatchObject({ id: wrong.rule.id });
      const versions = (await listRules()).filter((item) => item.regionId === kudus);
      expect(versions.map((item) => [item.version, item.rate, item.voided]).sort()).toEqual([[1, 0.5, true], [2, 0.12, false]]);
      await importRows([HEADER, line("3319", "2026-03", 1000)]);
      expect(await payments()).toMatchObject([{ share: 120, rate: 0.12 }]);
      await expect(endRule(wrong.rule.id, "2026-05", "sudah batal", "it-admin")).rejects.toMatchObject({ statusCode: 409 });
      expect(rule.effectiveTo).toBeNull();
    });

    const ofRegion = async (id: string) =>
      (await listRules()).filter((item) => item.regionId === id && !item.voided).map((item) => [item.rate, item.effectiveFrom, item.effectiveTo]).sort((a, b) => String(a[1]).localeCompare(String(b[1])));

    it("do not bring a corrected mistake back when the correction ends", async () => {
      const kudus = await regionId("3319");
      await createRule(input({ regionId: kudus, rate: 0.2, effectiveFrom: "2025-01" }), "it-admin");
      await createRule(input({ regionId: kudus, rate: 0.51, effectiveFrom: "2026-01" }), "it-admin");
      const correction = input({ regionId: kudus, rate: 0.155, effectiveFrom: "2026-01", effectiveTo: "2026-12" });
      await expect(previewRule(correction)).resolves.toMatchObject({ resumes: { from: "2027-01", rate: 0.2 } });
      await createRule(correction, "it-admin");
      expect(await ofRegion(kudus)).toEqual([[0.2, "2025-01", "2025-12"], [0.155, "2026-01", "2026-12"], [0.2, "2027-01", null]]);

      // Where nothing applied before, the wider rule takes over again.
      const jepara = await regionId("3320");
      await createRule(input({ regionId: jepara, rate: 0.51, effectiveFrom: "2026-01" }), "it-admin");
      await expect(previewRule({ ...correction, regionId: jepara })).resolves.toMatchObject({ resumes: null });
      await createRule({ ...correction, regionId: jepara }, "it-admin");
      expect(await ofRegion(jepara)).toEqual([[0.155, "2026-01", "2026-12"]]);
      // The national rule may not end that way.
      await createRule(input({ rate: 0.5, effectiveFrom: "2026-01" }), "it-admin");
      await createRule(input({ rate: 0.16, effectiveFrom: "2026-01", effectiveTo: "2026-06" }), "it-admin");
      expect((await listRules()).filter((item) => item.regionId === null && !item.voided).map((item) => [item.rate, item.effectiveFrom]).sort()).toEqual([[0.15, "1900-01"], [0.15, "2026-07"], [0.16, "2026-01"]]);
    });

    it("let a permanent rule take the place of a temporary one and what followed it", async () => {
      const kudus = await regionId("3319");
      await createRule(input({ regionId: kudus, rate: 0.2, effectiveFrom: "2025-01" }), "it-admin");
      await createRule(input({ regionId: kudus, rate: 0.1, effectiveFrom: "2026-03", effectiveTo: "2026-05" }), "it-admin");
      await createRule(input({ regionId: kudus, rate: 0.12, effectiveFrom: "2026-03" }), "it-admin");
      expect(await ofRegion(kudus)).toEqual([[0.2, "2025-01", "2026-02"], [0.12, "2026-03", null]]);
      // One that ends within what followed leaves the rest of it.
      await createRule(input({ regionId: kudus, rate: 0.3, effectiveFrom: "2026-08", effectiveTo: "2026-09" }), "it-admin");
      await createRule(input({ regionId: kudus, rate: 0.4, effectiveFrom: "2026-09", effectiveTo: "2026-11" }), "it-admin");
      expect(await ofRegion(kudus)).toEqual([
        [0.2, "2025-01", "2026-02"], [0.12, "2026-03", "2026-07"], [0.3, "2026-08", "2026-08"], [0.4, "2026-09", "2026-11"], [0.12, "2026-12", null]
      ]);
    });

    it("return to the interrupted rule after a temporary one", async () => {
      const jateng = await regionId("33");
      await createRule(input({ regionId: jateng, rate: 0.2, effectiveFrom: "2025-01" }), "it-admin");
      const temporary = input({ regionId: jateng, rate: 0.1, effectiveFrom: "2026-01", effectiveTo: "2026-03" });
      await expect(previewRule(temporary)).resolves.toMatchObject({ resumes: { from: "2026-04", rate: 0.2 } });
      await createRule(temporary, "it-admin");
      await createRule(input({ rate: 0.12, effectiveFrom: "2026-02", effectiveTo: "2026-02" }), "it-admin");
      await importRows([HEADER, ...["2025-12", "2026-02", "2026-04"].map((period) => line("3319", period, 1000)), line("5171", "2026-02", 1000), line("5171", "2026-03", 1000)]);
      expect((await payments()).map((row) => [row.code, row.period, row.rate])).toEqual([
        ["3319", "2025-12", 0.2], ["3319", "2026-02", 0.1], ["3319", "2026-04", 0.2], ["5171", "2026-02", 0.12], ["5171", "2026-03", 0.15]
      ]);
    });

    it("preview the effect without changing anything", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-15T00:00:00Z") });
      try {
        await importRows([HEADER, line("3319", "2026-03", 1), line("3320", "2026-04", 1), line("5171", "2026-04", 1)]);
        await createRule(input({ rate: 0.1, regionId: await regionId("3320"), effectiveFrom: "2026-04" }), "it-admin");
        const before = await listRules();
        const preview = await previewRule(input({ regionId: await regionId("33"), effectiveFrom: "2026-04" }));
        // Jepara keeps its own rule, Denpasar is in another province: only Kudus is affected.
        expect(preview).toMatchObject({
          supersedes: null, unchangedPayments: 1,
          estimate: { from: "2025-07", to: "2026-06", affectedRegions: 1, gross: 1_000_000, currentShare: 150_000, newShare: 200_000, difference: 50_000 }
        });
        expect(await listRules()).toEqual(before);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
