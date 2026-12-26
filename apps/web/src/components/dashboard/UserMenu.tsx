import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, LogIn, LogOut, SunMoon, UserRound } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { apiClient } from "../../api/client";
import { useToast } from "../../hooks/useToast";
import { leaveDevice, useAuth } from "../../lib/auth";
import { ROLE_LABELS } from "../../lib/labels";
import { loginPath } from "../../lib/return-path";
import { PressRing } from "../ui/PressRing";

/** The server's identity while sign-in is switched off (AUTH_DISABLED). */
const DEV_ACCOUNT_ID = "dev-user";

const itemClass =
  "flex cursor-pointer select-none items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 outline-none data-[highlighted]:bg-slate-100 dark:text-slate-200 dark:data-[highlighted]:bg-slate-800";

function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
}

interface UserMenuProps {
  /** Offered here on a phone, where the top bar has no room for its own button. */
  themeLabel?: string;
  onToggleTheme?: () => void;
}

export function UserMenu({ themeLabel, onToggleTheme }: UserMenuProps) {
  const { user, status } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { addToast } = useToast();
  const logout = useMutation({
    mutationFn: () => {
      // First to a page visitors may see, so that leaving is not answered with a sign-in form.
      navigate("/map");
      return leaveDevice();
    },
    onSuccess: (told) => {
      if (!told) addToast("info", "Anda sudah keluar dari perangkat ini. Server diberi tahu begitu tersambung lagi");
    }
  });

  if (!user) {
    return status === "loading" ? (
      <div className="h-10 w-10 animate-pulse rounded-full bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
    ) : (
      <PressRing>
        <Link
          to={loginPath(location)}
          className="ls-btn is-compact inline-flex shrink-0 items-center gap-2 text-sm"
        >
          <LogIn className="hidden h-4 w-4 sm:block" aria-hidden="true" />
          Masuk
        </Link>
      </PressRing>
    );
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        // All that can be seen, for people who call a button by what they read on it: on a phone that is the initials.
        aria-label={`Menu akun ${initials(user.name)} ${user.name} ${ROLE_LABELS[user.role]}`}
        className="flex shrink-0 items-center gap-2.5 rounded-full p-0.5 text-left hover:bg-(--c2)/15 md:pr-3"
      >
        <span className="ls-icon is-round shrink-0 text-sm font-extrabold" aria-hidden="true">
          {initials(user.name)}
        </span>{" "}
        <span className="hidden min-w-0 flex-col md:flex">
          <span className="max-w-40 truncate text-sm font-bold leading-tight">{user.name}</span>{" "}
          <span className="text-xs font-medium text-(--ink)/80">{ROLE_LABELS[user.role]}</span>
        </span>
        <ChevronDown className="hidden h-4 w-4 opacity-70 md:block" aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className="ls-card z-[9999] w-64 p-2 [--r:24px]">
          <DropdownMenu.Label className="px-3 py-2">
            <span className="block truncate text-sm font-bold text-slate-900 dark:text-slate-100">{user.name}</span>
            <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{user.email}</span>
          </DropdownMenu.Label>
          <DropdownMenu.Separator className="my-1 h-px bg-slate-100 dark:bg-slate-800" />
          {onToggleTheme && (
            <DropdownMenu.Item className={`${itemClass} sm:hidden`} onSelect={(event) => { event.preventDefault(); onToggleTheme(); }}>
              <SunMoon className="h-4 w-4" aria-hidden="true" />
              {themeLabel}
            </DropdownMenu.Item>
          )}
          {user.id === DEV_ACCOUNT_ID ? (
            <p className="px-3 py-2 text-xs leading-5 text-slate-500 dark:text-slate-400">Sistem masuk dimatikan di lingkungan pengembangan ini.</p>
          ) : (
            <>
              <DropdownMenu.Item asChild>
                <Link to="/profile" className={itemClass}>
                  <UserRound className="h-4 w-4" aria-hidden="true" />
                  Profil & keamanan
                </Link>
              </DropdownMenu.Item>
              <DropdownMenu.Item className={itemClass} onSelect={() => logout.mutate()}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Keluar
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
