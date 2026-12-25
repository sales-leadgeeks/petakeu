import * as Popover from "@radix-ui/react-popover";
import { AlertTriangle, Bell, CheckCheck } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { useMarkNotificationsRead, useNotifications, useUnreadCounts } from "../../hooks/useNotifications";
import { useAuth } from "../../lib/auth";
import { formatDateTime, formatNumber } from "../../lib/format";
import { QueryState, queryStateProps } from "../ui/QueryState";

import type { AppNotification } from "../../types/notification";

/** Unread messages and alerts, for everyone who is signed in. */
export function NotificationBell() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const counts = useUnreadCounts(Boolean(user));
  if (!user) return null;

  const { messages = 0, alerts = 0 } = counts.data ?? {};
  const total = messages + alerts;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-xs transition hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100"
        aria-label={total > 0 ? `Pemberitahuan, ${formatNumber(total)} belum dibaca` : "Pemberitahuan"}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {total > 0 && (
          <span aria-hidden="true" data-testid="unread-badge" className="absolute -right-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-bold leading-5 text-white">
            {total > 99 ? "99+" : total}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={8}
          aria-label="Pemberitahuan"
          className="z-[9999] flex max-h-[min(34rem,80vh)] w-[min(24rem,calc(100vw-1rem))] flex-col rounded-2xl border border-slate-200 bg-white shadow-xl outline-none dark:border-slate-700 dark:bg-slate-900"
        >
          <Link
            to="/alerts"
            onClick={() => setOpen(false)}
            className="flex items-center gap-3 rounded-t-2xl border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 dark:border-slate-800 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <AlertTriangle className={`h-4 w-4 shrink-0 ${alerts > 0 ? "text-rose-600 dark:text-rose-400" : "text-slate-400"}`} aria-hidden="true" />
            <span className="flex-1">{alerts > 0 ? `${formatNumber(alerts)} peringatan fiskal belum dibaca` : "Tidak ada peringatan fiskal baru"}</span>
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">Buka</span>
          </Link>
          <MessageList unread={messages} onNavigate={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function MessageList({ unread, onNavigate }: { unread: number; onNavigate: () => void }) {
  const list = useNotifications(true);
  const markRead = useMarkNotificationsRead();
  const items = list.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <>
      <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-3">
        <h2 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Pesan</h2>
        {unread > 0 && (
          <button
            type="button"
            onClick={(event) => { event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus(); markRead.mutate(undefined); }}
            disabled={markRead.isPending}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60 dark:text-emerald-400 dark:hover:bg-slate-800"
          >
            <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Tandai semua dibaca
          </button>
        )}
      </div>
      <div className="overflow-y-auto px-2 pb-2">
        <QueryState {...queryStateProps(list, items.length === 0)} emptyTitle="Belum ada pesan." loadingLabel="Memuat pesan…" compact>
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <Message item={item} onOpen={() => { if (!item.readAt) markRead.mutate([item.id]); if (item.link) onNavigate(); }} />
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <button type="button" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} className="mt-1 w-full rounded-xl py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800">
              {list.isFetchingNextPage ? "Memuat…" : "Pesan sebelumnya"}
            </button>
          )}
        </QueryState>
      </div>
    </>
  );
}

function Message({ item, onOpen }: { item: AppNotification; onOpen: () => void }) {
  const unread = item.readAt === null;
  const className =
    "flex w-full gap-2.5 rounded-xl px-2 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 dark:hover:bg-slate-800";
  const content = (
    <>
      <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${unread ? "bg-emerald-600" : "bg-transparent"}`} />
      <span className="min-w-0 flex-1">
        <span className={`block break-words text-sm ${unread ? "font-bold text-slate-900 dark:text-slate-100" : "font-medium text-slate-700 dark:text-slate-300"}`}>
          {unread && <span className="sr-only">Belum dibaca: </span>}
          {item.title}
        </span>
        {item.body && <span className="mt-0.5 line-clamp-3 block whitespace-pre-line break-words text-xs text-slate-600 dark:text-slate-400">{item.body}</span>}
        <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">{formatDateTime(item.createdAt)}</span>
      </span>
    </>
  );
  return item.link ? <Link to={item.link} onClick={onOpen} className={className}>{content}</Link> : <button type="button" onClick={onOpen} className={className}>{content}</button>;
}
