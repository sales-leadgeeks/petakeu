import {
  BarChart3,
  BellRing,
  ClipboardCheck,
  FileEdit,
  FileText,
  Info,
  LifeBuoy,
  Map as MapIcon,
  Percent,
  RotateCw,
  ShieldCheck,
  Tags,
  Target,
  UploadCloud,
  UsersRound,
  Webhook,
  type LucideIcon
} from "lucide-react";

import type { UserRole } from "../lib/auth";

/** Stable page identifiers used by the sidebar, route guards, and page titles. */
export type AppRouteKey = "map" | "analytics" | "alerts" | "reports" | "upload" | "help" | "about" | "audit" | "report-builder" | "approvals" | "targets" | "fiscal-rules" | "users" | "region-aliases" | "integrations" | "failed-work";

export interface AppRouteDefinition {
  key: AppRouteKey;
  path: string;
  label: string;
  title: string;
  icon: LucideIcon;
  section: "analysis" | "tools";
  /** Minimum role required by the corresponding backend surface. */
  minimumRole: UserRole;
}

/**
 * Keep this list as the single source of truth for page URLs, navigation copy,
 * titles, and the minimum backend role for each surface.
 */
export const APP_ROUTES: readonly AppRouteDefinition[] = [
  {
    key: "map",
    path: "/map",
    label: "Peta Panas",
    title: "Peta Panas & Visualisasi Spasial",
    icon: MapIcon,
    section: "analysis",
    minimumRole: "public"
  },
  {
    key: "analytics",
    path: "/analytics",
    label: "Analitik Eksekutif",
    title: "Analitik Eksekutif & Kepatuhan Pelaporan",
    icon: BarChart3,
    section: "analysis",
    minimumRole: "viewer"
  },
  {
    key: "alerts",
    path: "/alerts",
    label: "Peringatan Fiskal",
    title: "Peringatan Fiskal & Tindak Lanjut",
    icon: BellRing,
    section: "analysis",
    minimumRole: "viewer"
  },
  {
    key: "reports",
    path: "/reports",
    label: "Ringkasan Laporan",
    title: "Ringkasan Laporan Pendapatan & Ekspor",
    icon: FileText,
    section: "analysis",
    minimumRole: "viewer"
  },
  {
    key: "upload",
    path: "/uploads",
    label: "Unggah Data Excel",
    title: "Unggah Data Excel (Validasi & Unggah Massal)",
    icon: UploadCloud,
    section: "tools",
    minimumRole: "operator"
  },
  {
    key: "help",
    path: "/bantuan",
    label: "Bantuan",
    title: "Bantuan — Panduan & Istilah",
    icon: LifeBuoy,
    section: "tools",
    minimumRole: "public"
  },
  {
    key: "about",
    path: "/about",
    label: "Tentang Petakeu",
    title: "Tentang Petakeu — Arsitektur & Fitur",
    icon: Info,
    section: "tools",
    minimumRole: "public"
  },
  {
    key: "audit",
    path: "/admin/audit",
    label: "Jejak Audit",
    title: "Jejak Audit — Kepatuhan & Tata Kelola",
    icon: ShieldCheck,
    section: "tools",
    minimumRole: "admin"
  },
  {
    key: "report-builder",
    path: "/admin/report-builder",
    label: "Penyusun Laporan",
    title: "Penyusun Templat Laporan",
    icon: FileEdit,
    section: "tools",
    minimumRole: "admin"
  },
  {
    key: "approvals",
    path: "/admin/approvals",
    label: "Persetujuan",
    title: "Persetujuan Unggahan & Kunci Periode",
    icon: ClipboardCheck,
    section: "tools",
    minimumRole: "admin"
  },
  {
    key: "targets",
    path: "/admin/targets",
    label: "Target Pendapatan",
    title: "Target Pendapatan per Wilayah",
    icon: Target,
    section: "tools",
    minimumRole: "admin"
  },
  {
    key: "fiscal-rules",
    path: "/admin/fiscal-rules",
    label: "Aturan Bagi Hasil",
    title: "Aturan Bagi Hasil Provinsi",
    icon: Percent,
    section: "tools",
    minimumRole: "admin"
  },
  {
    key: "users",
    path: "/admin/users",
    label: "Pengguna",
    title: "Pengguna, Peran & Wilayah Kerja",
    icon: UsersRound,
    section: "tools",
    minimumRole: "admin"
  },
  {
    key: "region-aliases",
    path: "/admin/region-aliases",
    label: "Alias Wilayah",
    title: "Alias Nama Wilayah untuk Impor",
    icon: Tags,
    section: "tools",
    minimumRole: "admin"
  },
  {
    key: "integrations",
    path: "/admin/integrations",
    label: "Integrasi",
    title: "Integrasi: Kunci API & Webhook",
    icon: Webhook,
    section: "tools",
    minimumRole: "admin"
  },
  {
    key: "failed-work",
    path: "/admin/failed-work",
    label: "Pekerjaan Gagal",
    title: "Pekerjaan Gagal karena Gangguan Sistem",
    icon: RotateCw,
    section: "tools",
    minimumRole: "admin"
  }
] as const;

/** Reached from the account menu, not from the navigation. */
export const PROFILE_ROUTE = {
  path: "/profile",
  label: "Profil & keamanan",
  minimumRole: "viewer"
} as const;

const ROLE_LEVEL: Readonly<Record<UserRole, number>> = Object.freeze({
  public: 0,
  viewer: 1,
  operator: 2,
  admin: 3
});

export function getRouteByKey(key: AppRouteKey): AppRouteDefinition {
  return APP_ROUTES.find((route) => route.key === key) ?? APP_ROUTES[0];
}

export function getRouteByPath(pathname: string): AppRouteDefinition | undefined {
  return APP_ROUTES.find((route) => route.path === pathname);
}

/** Same hierarchy as the API. A null role is not known yet and opens public pages only. */
export function hasMinimumRouteRole(role: UserRole | null, minimumRole: UserRole): boolean {
  if (minimumRole === "public") return true;
  return role !== null && ROLE_LEVEL[role] >= ROLE_LEVEL[minimumRole];
}

export function canAccessRoute(role: UserRole | null, route: Pick<AppRouteDefinition, "minimumRole">): boolean {
  return hasMinimumRouteRole(role, route.minimumRole);
}
