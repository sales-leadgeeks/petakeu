import {
  ChevronLeft,
  ChevronRight,
  Map as MapIcon,
  HeartPulse,
  type LucideIcon
} from "lucide-react";
import classNames from "clsx";

import { useAuth } from "../../lib/auth";

import { SystemStatus } from "./SystemStatus";

export interface SidebarItem {
  key: string;
  label: string;
  icon: LucideIcon;
  badge?: string;
  section?: "analysis" | "tools";
}

interface SidebarProps {
  items: SidebarItem[];
  activeKey: string;
  onSelect: (key: string) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
}

export function Sidebar({ items, activeKey, onSelect, collapsed, onCollapsedChange }: SidebarProps) {
  const { user } = useAuth();
  const analysisItems = items.filter((item) => item.section === "analysis" || !item.section);
  const toolItems = items.filter((item) => item.section === "tools");

  return (
    <aside
      className={classNames(
        "group/sidebar relative z-40 flex h-full select-none flex-col text-(--ink) transition-[width] duration-300",
        collapsed ? "w-20" : "w-72"
      )}
    >
      {/* Petakeu Brand Header */}
      <div className={classNames("flex items-center gap-3 py-6", collapsed ? "justify-center px-2" : "px-6")}>
        <div className="ls-icon shrink-0">
          <MapIcon className="h-6 w-6" />
        </div>
        {!collapsed && (
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5">
              <span className="font-heading text-xl font-bold tracking-tight">PETAKEU</span>
              <span className="ls-well ls-pill px-2 py-0.5 text-[10px] font-bold">
                GOVTECH
              </span>
            </div>
            <span className="text-[11px] font-medium text-(--ink)/80">Pemasukan Fiskal Daerah</span>
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-6 pt-2 scrollbar-none">
        {/* MODUL ANALISIS Section */}
        <div className="space-y-1">
          {!collapsed && (
            <div className="px-3 py-1 text-[11px] font-semibold tracking-wide text-(--ink)/75">
              MODUL ANALISIS
            </div>
          )}
          <nav aria-label="Modul analisis" className="space-y-1">
            {analysisItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeKey === item.key;

              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelect(item.key)}
                  className={classNames(
                    "group relative flex w-full items-center gap-3 rounded-[20px] p-1.5 text-left text-sm font-semibold", collapsed && "justify-center",
                    isActive
                      ? "ls-card [--r:20px] font-bold text-(--ink)"
                      : "text-(--ink)/80 hover:bg-(--c2)/15 hover:text-(--ink)"
                  )}
                >
                  <span className={isActive ? "ls-icon is-small shrink-0" : "grid h-9.5 w-9.5 shrink-0 place-items-center"}>
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {!collapsed && <span className="flex-1 truncate">{item.label}</span>}

                  {/* Badge */}
                  {!collapsed && item.badge && (
                    <span className="ls-well ls-pill px-2.5 py-0.5 text-xs font-bold">
                      {item.badge}
                    </span>
                  )}

                  {/* Collapsed Tooltip */}
                  {collapsed && (
                    <span className="pointer-events-none absolute left-full ml-3.5 whitespace-nowrap rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white shadow-xl opacity-0 transition-all duration-200 group-hover:opacity-100 z-50 dark:bg-slate-700">
                      {item.label}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* ALAT & PENGOLAHAN DATA Section */}
        <div className="space-y-1 pt-1">
          {!collapsed && (
            <div className="px-3 py-1 text-[11px] font-semibold tracking-wide text-(--ink)/75">
              PENGOLAHAN DATA
            </div>
          )}
          <nav aria-label="Pengolahan data" className="space-y-1">
            {toolItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeKey === item.key;

              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelect(item.key)}
                  className={classNames(
                    "group relative flex w-full items-center gap-3 rounded-[20px] p-1.5 text-left text-sm font-semibold", collapsed && "justify-center",
                    isActive
                      ? "ls-card [--r:20px] font-bold text-(--ink)"
                      : "text-(--ink)/80 hover:bg-(--c2)/15 hover:text-(--ink)"
                  )}
                >
                  <span className={isActive ? "ls-icon is-small shrink-0" : "grid h-9.5 w-9.5 shrink-0 place-items-center"}>
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {!collapsed && <span className="flex-1 truncate">{item.label}</span>}

                  {collapsed && (
                    <span className="pointer-events-none absolute left-full ml-3.5 whitespace-nowrap rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white shadow-xl opacity-0 transition-all duration-200 group-hover:opacity-100 z-50 dark:bg-slate-700">
                      {item.label}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Live system status (GET /meta/health); the API does not tell visitors. */}
        {!user ? null : collapsed ? (
          <SystemStatus compact />
        ) : (
          <div className="ls-well mt-4 space-y-3 p-4 [--r:32px]">
            <div className="flex items-center gap-3">
              <span className="ls-icon is-small shrink-0 [--a:#bfe9ff] [--b:#5cc3f0]" aria-hidden="true">
                <HeartPulse className="h-5 w-5" />
              </span>
              <h4 className="font-heading text-sm font-bold leading-tight">Kesehatan Sistem</h4>
            </div>
            <p className="text-xs leading-5 text-(--ink)/80">Basis data, Redis, penyimpanan &amp; antrean pekerjaan.</p>
            <SystemStatus />
          </div>
        )}
      </div>

      {/* Footer Toggle */}
      <div className="px-4 pb-5 pt-3">
        <button
          type="button"
          data-testid="sidebar-toggle-button"
          aria-label={collapsed ? "Tampilkan navigasi" : undefined}
          aria-expanded={!collapsed}
          onClick={() => onCollapsedChange(!collapsed)}
          className={classNames("ls-card ls-pill flex min-h-11 w-full items-center text-sm font-semibold", collapsed ? "justify-center" : "justify-between px-5")}
        >
          {!collapsed && <span>Sembunyikan Navigasi</span>}
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>
    </aside>
  );
}

