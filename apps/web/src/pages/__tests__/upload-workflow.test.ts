import { describe, expect, it } from "vitest";

import { UPLOAD_PHASE_LABELS } from "../../lib/labels";
import {
  UPLOAD_STEPS,
  deriveUploadPhase,
  readUploadLocation,
  uploadProgressPercent,
  uploadStepIndex,
  writeUploadLocation
} from "../upload-workflow";

import type { UploadPhase, UploadPhaseInput } from "../upload-workflow";

describe("resumable upload URL state", () => {
  it("restores upload and page from a direct-entry URL", () => {
    expect(readUploadLocation(new URLSearchParams("upload=upload-7&page=3"))).toEqual({ uploadId: "upload-7", page: 3 });
  });

  it("normalizes missing and invalid page values", () => {
    expect(readUploadLocation(new URLSearchParams("upload=upload-7&page=0"))).toEqual({ uploadId: "upload-7", page: 1 });
    expect(readUploadLocation(new URLSearchParams("page=not-a-number"))).toEqual({ uploadId: null, page: 1 });
  });

  it("preserves unrelated query parameters while moving through pages", () => {
    const params = writeUploadLocation(new URLSearchParams("period=2024-Q3"), "upload-7", 2);
    expect(params.toString()).toBe("period=2024-Q3&upload=upload-7&page=2");

    const reset = writeUploadLocation(params, null);
    expect(reset.toString()).toBe("period=2024-Q3");
  });

  it("keeps the history tab and filter params when the upload param changes", () => {
    const params = writeUploadLocation(new URLSearchParams("tab=riwayat&status=failed&q=jan"), "upload-9");
    expect(params.get("tab")).toBe("riwayat");
    expect(params.get("status")).toBe("failed");
    expect(params.get("q")).toBe("jan");
    expect(params.get("upload")).toBe("upload-9");
  });
});

const base: UploadPhaseInput = { status: null, uploading: false, rowsLoading: false, confirmed: false, cancelled: false, committing: false, hasUpload: false };

describe("deriveUploadPhase", () => {
  const cases: Array<[string, Partial<UploadPhaseInput>, UploadPhase]> = [
    ["no upload yet", {}, "idle"],
    ["file being sent", { uploading: true }, "uploading"],
    ["file being sent wins over a stale status", { uploading: true, status: "failed", hasUpload: true }, "uploading"],
    ["upload id present, status not loaded", { hasUpload: true }, "parsing"],
    ["queued", { status: "queued", hasUpload: true }, "parsing"],
    ["processing", { status: "processing", hasUpload: true }, "parsing"],
    ["parsing", { status: "parsing", hasUpload: true }, "parsing"],
    ["parsed but rows still loading", { status: "parsed", hasUpload: true, rowsLoading: true }, "parsing"],
    ["parsed with rows", { status: "parsed", hasUpload: true }, "review"],
    ["awaiting confirmation", { status: "awaiting_confirmation", hasUpload: true }, "review"],
    ["confirm request in flight", { status: "awaiting_confirmation", hasUpload: true, committing: true }, "committing"],
    ["server committing", { status: "committing", hasUpload: true }, "committing"],
    ["persisted", { status: "persisted", hasUpload: true }, "done"],
    ["confirmed locally before the server status catches up", { status: "awaiting_confirmation", hasUpload: true, confirmed: true }, "done"],
    ["failed", { status: "failed", hasUpload: true }, "failed"],
    ["failed even while rows are still loading", { status: "failed", hasUpload: true, rowsLoading: true }, "failed"],
    ["cancelled", { status: "cancelled", hasUpload: true }, "cancelled"],
    ["cancelled locally", { status: "awaiting_confirmation", hasUpload: true, cancelled: true }, "cancelled"]
  ];

  it.each(cases)("%s → %s", (_name, input, expected) => {
    expect(deriveUploadPhase({ ...base, ...input })).toBe(expected);
  });

  it("defaults hasUpload from the status when omitted", () => {
    expect(deriveUploadPhase({ status: null, uploading: false, rowsLoading: false, confirmed: false })).toBe("idle");
    expect(deriveUploadPhase({ status: "parsed", uploading: false, rowsLoading: false, confirmed: false })).toBe("review");
  });
});

describe("stepper index, progress and label per phase", () => {
  const table: Array<[UploadPhase, number, number, string]> = [
    ["idle", 0, 0, "Siap mengunggah"],
    ["uploading", 0, 0, "Mengunggah berkas"],
    ["parsing", 1, 33, "Memvalidasi berkas"],
    ["failed", 1, 33, "Gagal diproses"],
    ["review", 2, 67, "Menunggu tinjauan dan konfirmasi"],
    ["cancelled", 2, 67, "Dibatalkan"],
    ["committing", 3, 100, "Menyimpan data"],
    ["done", 3, 100, "Tersimpan"]
  ];

  it.each(table)("%s → step %i, %i %%, %s", (phase, index, percent, label) => {
    expect(uploadStepIndex(phase)).toBe(index);
    expect(uploadProgressPercent(phase)).toBe(percent);
    expect(UPLOAD_PHASE_LABELS[phase]).toBe(label);
  });

  it("names the four steps without a separate parse step", () => {
    expect(UPLOAD_STEPS).toEqual(["Unggah", "Validasi", "Tinjau & Koreksi", "Konfirmasi"]);
  });
});
