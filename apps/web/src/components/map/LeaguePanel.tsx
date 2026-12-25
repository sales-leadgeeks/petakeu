import { Trophy } from "lucide-react";

import { LEAGUE_TIER_LABELS } from "../../lib/labels";
import { Term } from "../ui/Term";

import { PANEL_CARD, PanelBody, PanelMessage } from "./MapPanel";

import type { useLeague } from "../../hooks/useMapPanels";
import type { LeagueItem } from "../../types/fiscal";
import type { MapStatus } from "./region-stat";

const ROW_LIMIT = 3;

const TIER_STYLES: Record<LeagueItem["tier"], { card: string; label: string }> = {
  gold: { card: "bg-amber-50/60 border-amber-200/80 dark:bg-amber-950/30 dark:border-amber-800", label: "text-amber-800 dark:text-amber-300" },
  silver: { card: "bg-slate-50 border-slate-200 dark:bg-slate-800/60 dark:border-slate-700", label: "text-slate-700 dark:text-slate-300" },
  bronze: { card: "bg-orange-50/60 border-orange-200/80 dark:bg-orange-950/30 dark:border-orange-900", label: "text-orange-800 dark:text-orange-300" }
};

export function LeaguePanel({ status, onRetry, league }: { status: MapStatus; onRetry: () => void; league: ReturnType<typeof useLeague> }) {
  const items = league.data ?? [];
  const goldCount = items.filter((item) => item.tier === "gold").length;
  return (
    <div className={`${PANEL_CARD} space-y-4`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy className="h-5 w-5 text-amber-500" aria-hidden="true" />
          <h2 className="text-lg font-bold text-slate-900 font-heading dark:text-slate-100">RankFin Liga</h2>
          <Term id="liga" />
        </div>
        {status === "success" && league.data && (
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-extrabold text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            {goldCount} Emas
          </span>
        )}
      </div>
      <div className="space-y-3">
        <PanelBody status={status} onRetry={onRetry} query={league}>
          {items.length === 0 && <PanelMessage>Belum ada peringkat untuk periode ini.</PanelMessage>}
          {items.slice(0, ROW_LIMIT).map((item) => (
            <div key={item.regionId} className={`p-3 rounded-2xl border space-y-1 ${TIER_STYLES[item.tier].card}`}>
              <span className={`text-[10px] font-extrabold uppercase font-heading ${TIER_STYLES[item.tier].label}`}>
                #{item.rank} · {LEAGUE_TIER_LABELS[item.tier]}
              </span>
              <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">{item.regionName}</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {[...(item.score === undefined ? [] : [`Skor ${item.score}`]), ...(item.badges.length > 0 ? [item.badges.join(", ")] : [])].join(" · ")}
              </p>
            </div>
          ))}
        </PanelBody>
      </div>
    </div>
  );
}
