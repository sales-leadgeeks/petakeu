/**
 * Bahasa Indonesia display labels for every enum the UI renders.
 *
 * Raw enum values (API/status identifiers) must never be rendered directly;
 * look them up here instead so each enum has exactly one label map.
 */
import type { UserRole } from "./auth";
import type { ApprovalStatus } from "../types/approval";
import type { AnalyticsAmountBasis, AnalyticsRankingCriterion, ReportingStatus } from "../types/analytics";
import type { LeagueItem, RiskCategory } from "../types/fiscal";
import type { ReportStatus } from "../types/report";
import type { UploadStatus, ValidationSeverity } from "../types/upload";
import type { UploadPhase } from "../pages/upload-workflow";

export const UPLOAD_STATUS_LABELS: Record<UploadStatus, string> = {
  queued: "Dalam antrean",
  processing: "Membaca berkas",
  parsing: "Membaca berkas",
  parsed: "Berkas selesai dibaca",
  awaiting_confirmation: "Menunggu konfirmasi",
  committing: "Menyimpan data",
  persisted: "Tersimpan",
  failed: "Gagal diproses",
  cancelled: "Dibatalkan"
};

export type ReportDisplayStatus = ReportStatus | "expired";

export const REPORT_STATUS_LABELS: Record<ReportDisplayStatus, string> = {
  queued: "Antrean",
  processing: "Diproses",
  completed: "Selesai",
  failed: "Gagal",
  expired: "Kedaluwarsa"
};

export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  draft: "Draft",
  under_review: "Dalam Tinjauan",
  approved: "Disetujui",
  published: "Dipublikasikan"
};

export type PeriodLockState = "locked" | "unlocked";

export const PERIOD_LOCK_LABELS: Record<PeriodLockState, string> = {
  locked: "Terkunci",
  unlocked: "Tidak terkunci"
};

export const REPORTING_STATUS_LABELS: Record<ReportingStatus, string> = {
  reported: "Melapor",
  missing: "Belum lapor",
  delayed: "Terlambat",
  pending: "Belum jatuh tempo"
};

export const LEAGUE_TIER_LABELS: Record<LeagueItem["tier"], string> = {
  gold: "Emas",
  silver: "Perak",
  bronze: "Perunggu"
};

export const RISK_CATEGORY_LABELS: Record<RiskCategory, string> = {
  red: "Merah",
  orange: "Oranye",
  green: "Hijau",
  unreported: "Belum lapor"
};

export const AMOUNT_BASIS_LABELS: Record<AnalyticsAmountBasis, string> = {
  gross: "Bruto",
  share: "Bagian provinsi",
  net: "Netto"
};

export const RANKING_CRITERION_LABELS: Record<AnalyticsRankingCriterion, string> = {
  total: "Total",
  monthly_average: "Rata-rata bulanan",
  target_achievement: "Pencapaian target",
  growth: "Pertumbuhan",
  surplus: "Surplus",
  deficit: "Defisit"
};

/** Shown wherever confirmed data is not visible to the public yet. */
export const UNPUBLISHED_LABEL = "Belum dipublikasikan";

export const VALIDATION_SEVERITY_LABELS: Record<ValidationSeverity, string> = {
  error: "Kesalahan",
  warning: "Peringatan",
  info: "Info"
};

/** Upload lifecycle phase (derived client-side, see `deriveUploadPhase`); shared by the status label and progress bar. */
export const UPLOAD_PHASE_LABELS: Record<UploadPhase, string> = {
  idle: "Siap mengunggah",
  uploading: "Mengunggah berkas",
  parsing: "Memvalidasi berkas",
  review: "Menunggu tinjauan dan konfirmasi",
  committing: "Menyimpan data",
  done: "Tersimpan",
  failed: "Gagal diproses",
  cancelled: "Dibatalkan"
};

export const ROLE_LABELS: Record<UserRole, string> = {
  public: "Publik",
  viewer: "Pengamat",
  operator: "Operator",
  admin: "Admin"
};
