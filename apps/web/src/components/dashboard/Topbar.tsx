import * as Select from "@radix-ui/react-select";
import classNames from "clsx";
import { ChevronDown, Menu, Search, Calendar, Sun, Moon, Monitor, Lock } from "lucide-react";

import { formatPeriod } from "../analytics/analytics-utils";
import { usePeriodLocks } from "../../hooks/useApprovals";
import { useAuth } from "../../lib/auth";
import { PERIOD_LOCK_LABELS } from "../../lib/labels";

import { DataFreshness } from "./DataFreshness";
import { NotificationBell } from "./NotificationBell";
import { UserMenu } from "./UserMenu";

import type { ThemeMode } from "../../hooks/useTheme";
import type { UserRole } from "../../lib/auth";

interface TopbarProps {
  /** Page title supplied by the shell; not rendered here (pages render their own headings). */
  title?: string;
  /** Selected month (YYYY-MM); undefined until the period list has loaded. */
  period?: string;
  periods: string[];
  role?: UserRole | null;
  onPeriodChange: (value: string) => void;
  onToggleSidebar: () => void;
  isMobileSidebarOpen: boolean;
  onOpenCommandPalette?: () => void;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
}

export function Topbar({
  period,
  periods,
  onPeriodChange,
  onToggleSidebar,
  isMobileSidebarOpen,
  onOpenCommandPalette,
  theme,
  onToggleTheme,
  role
}: TopbarProps) {
  const { user } = useAuth();
  const locksQuery = usePeriodLocks({ role });
  const periodLocked = Boolean(period && locksQuery.data?.some((lock) => lock.period === period));
  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  const themeLabel = theme === "dark" ? "Tema Gelap" : theme === "light" ? "Tema Terang" : "Tema Sistem";

  return (
    <header className="@container/topbar sticky top-0 z-30 flex h-20 w-full items-center justify-between gap-2 border-b sm:gap-3 border-slate-100 bg-white/90 px-2 backdrop-blur-md sm:px-6 transition-colors dark:border-slate-800 dark:bg-slate-900/90">
      {/* Left: Mobile Toggle & Regional Search Bar */}
      <div className="flex min-w-0 max-w-md flex-1 items-center gap-1.5 sm:gap-4">
        <button
          type="button"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 text-slate-600 shadow-xs transition hover:bg-slate-100 hover:text-slate-900 lg:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100"
          onClick={onToggleSidebar}
          aria-label={isMobileSidebarOpen ? "Tutup navigasi" : "Buka navigasi"}
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* Mobile: icon-only search — triggers Command Palette */}
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Cari wilayah atau halaman"
          title="Cari wilayah atau halaman"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 text-slate-600 shadow-xs transition hover:bg-slate-100 hover:text-slate-900 sm:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100"
        >
          <Search className="h-5 w-5" aria-hidden="true" />
        </button>

        {/* Regional Search Bar — triggers Command Palette */}
        <div className="relative hidden min-w-0 flex-1 items-center sm:flex">
          <Search className="absolute left-4 h-4 w-4 text-slate-400 dark:text-slate-500" aria-hidden="true" />
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="w-full cursor-pointer truncate rounded-full border border-slate-200/80 bg-slate-50/80 py-2.5 pl-11 pr-12 text-left text-sm text-slate-600 outline-none transition hover:border-emerald-500 hover:bg-white focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-500/20 font-medium dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-400 dark:hover:border-emerald-500 dark:hover:bg-slate-800 dark:focus:bg-slate-800"
          >
            Cari Wilayah / Provinsi / Kab / Kota...
          </button>
          <kbd
            title="Ctrl+K / ⌘K"
            className="absolute right-3 inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 shadow-xs dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200"
          >
            ⌘K
          </kbd>
        </div>
      </div>

      {/* Right: Period Select, Theme Toggle & Account Menu */}
      <div className="flex shrink-0 items-center gap-1 sm:gap-2 @min-[52rem]/topbar:gap-3">
        {/* Period Selector */}
        <PeriodSelect value={period} onValueChange={onPeriodChange} options={periods} />
        {periodLocked && (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full text-[11px] font-bold text-amber-900 sm:border sm:border-amber-300 sm:bg-amber-50 sm:px-2.5 sm:py-1 dark:text-amber-300 sm:dark:border-amber-700 sm:dark:bg-amber-900/30"
            title={`Periode ${formatPeriod(period)} dikunci oleh admin`}
            data-testid="period-locked-badge"
          >
            <Lock className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{PERIOD_LOCK_LABELS.locked}</span>
          </span>
        )}

        {/* Data freshness ("Data per …") */}
        <DataFreshness period={period} role={role} />

        {/* Theme Toggle */}
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            className={classNames(
              "h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-xs transition hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100",
              // On a phone the bell takes this place, and the theme is in the account menu.
              user ? "hidden sm:inline-flex" : "inline-flex"
            )}
            aria-label={themeLabel}
            title={themeLabel}
          >
            <ThemeIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        <NotificationBell />
        <UserMenu themeLabel={themeLabel} onToggleTheme={onToggleTheme} />
      </div>
    </header>
  );
}

interface PeriodSelectProps {
  value?: string;
  options: string[];
  onValueChange: (value: string) => void;
}

function PeriodSelect({ value, options, onValueChange }: PeriodSelectProps) {
  return (
    <Select.Root value={value ?? ""} onValueChange={onValueChange} disabled={options.length === 0}>
      <Select.Trigger
        className="inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-200 bg-white px-3 text-xs sm:gap-2 sm:px-3.5 font-bold text-slate-700 shadow-xs transition hover:border-emerald-500 hover:text-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-emerald-500 dark:hover:text-emerald-400"
        aria-label="Pilih periode"
      >
        <Calendar className="hidden h-3.5 w-3.5 text-emerald-600 sm:block dark:text-emerald-400" />
        <Select.Value placeholder="Belum ada data" />
        <Select.Icon>
          <ChevronDown className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="z-[9999] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
          position="popper"
          sideOffset={6}
        >
          <Select.Viewport className="p-1.5 space-y-1">
            {options.map((option) => (
              <Select.Item
                key={option}
                value={option}
                className={classNames(
                  "flex cursor-pointer select-none items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-xs font-bold transition",
                  option === value
                    ? "bg-emerald-50 text-emerald-800 font-bold border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                )}
              >
                <Select.ItemText>{formatPeriod(option)}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
