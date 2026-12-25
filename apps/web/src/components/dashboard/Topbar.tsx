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
    <header className="@container/topbar topbar sticky top-0 z-30 flex h-20 w-full shrink-0 items-center justify-between gap-2 px-3 sm:gap-3 sm:px-8 lg:px-9">
      {/* Left: Mobile Toggle & Regional Search Bar */}
      <div className="flex min-w-0 max-w-md flex-1 items-center gap-1.5 sm:gap-4">
        <button
          type="button"
          className="ls-card ls-pill inline-flex h-11 w-11 shrink-0 items-center justify-center lg:hidden"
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
          className="ls-card ls-pill inline-flex h-11 w-11 shrink-0 items-center justify-center sm:hidden"
        >
          <Search className="h-5 w-5" aria-hidden="true" />
        </button>

        {/* Regional Search Bar — triggers Command Palette */}
        <div className="relative hidden min-w-0 flex-1 items-center sm:flex">
          <Search className="pointer-events-none absolute left-4 z-10 h-4 w-4 text-(--ink)/80" aria-hidden="true" />
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="ls-well ls-pill min-h-11 w-full cursor-pointer truncate pl-11 pr-14 text-left text-sm font-medium text-(--ink)/80 hover:text-(--ink)"
          >
            Cari Wilayah / Provinsi / Kab / Kota...
          </button>
          <kbd
            title="Ctrl+K / ⌘K"
            className="ls-card pointer-events-none absolute! right-2.5 inline-flex items-center gap-0.5 px-2.5 py-1 text-[11px] font-bold [--r:10px]"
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
            className="inline-flex shrink-0 items-center gap-1 rounded-full ls-well ls-pill px-2 py-1 text-xs font-bold text-amber-900 sm:px-3 sm:py-1.5 dark:text-amber-200"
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
              "ls-card ls-pill h-11 w-11 shrink-0 items-center justify-center",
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
        className="ls-card ls-pill inline-flex h-11 items-center gap-1.5 whitespace-nowrap px-3.5 text-sm font-bold sm:gap-2 sm:px-4"
        aria-label="Pilih periode"
      >
        <Calendar className="hidden h-4 w-4 sm:block" aria-hidden="true" />
        <Select.Value placeholder="Belum ada data" />
        <Select.Icon>
          <ChevronDown className="h-4 w-4 opacity-70" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="ls-card z-[9999] overflow-hidden [--r:24px]"
          position="popper"
          sideOffset={6}
        >
          <Select.Viewport className="p-1.5 space-y-1">
            {options.map((option) => (
              <Select.Item
                key={option}
                value={option}
                className={classNames(
                  "flex min-h-10 cursor-pointer select-none items-center justify-between gap-3 px-4 py-2 text-sm font-semibold outline-none data-[highlighted]:text-(--ink)",
                  option === value
                    ? "ls-well is-pressed ls-pill"
                    : "rounded-full text-(--ink)/80 data-[highlighted]:bg-(--c2)/18"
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
