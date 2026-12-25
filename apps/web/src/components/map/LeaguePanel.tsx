import { Trophy } from "lucide-react";

import { LEAGUE_TIER_LABELS } from "../../lib/labels";
import { cn } from "../../lib/utils";
import { Term } from "../ui/Term";

import { CHIP, PANEL_CARD, PanelBody, PanelMessage } from "./MapPanel";

import type { useLeague } from "../../hooks/useMapPanels";
import type { LeagueItem } from "../../types/fiscal";
import type { MapStatus } from "./region-stat";

const ROW_LIMIT = 3;

/** The metal of each medal, light to deep. */
const TIER_METALS: Record<LeagueItem["tier"], string> = {
  gold: "[--a:#fff0a0] [--b:#f5b93a]",
  silver: "[--a:#ffffff] [--b:#b4c6cf]",
  bronze: "[--a:#ffd9b0] [--b:#df9560]"
};

export function LeaguePanel({ status, onRetry, league }: { status: MapStatus; onRetry: () => void; league: ReturnType<typeof useLeague> }) {
  const items = league.data ?? [];
  const goldCount = items.filter((item) => item.tier === "gold").length;
  return (
    <div className={cn(PANEL_CARD, "ls-stack h-full space-y-5")}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className="ls-icon is-small shrink-0 [--a:#fff0a0] [--b:#f5b93a]" aria-hidden="true"><Trophy className="h-4.5 w-4.5" /></span>
          <h2 className="font-heading text-xl font-bold tracking-tight">RankFin Liga</h2>
          <Term id="liga" />
        </div>
        {status === "success" && league.data && (
          <span className={CHIP}>{goldCount} Emas</span>
        )}
      </div>
      <div className="space-y-3">
        <PanelBody status={status} onRetry={onRetry} query={league}>
          {items.length === 0 && <PanelMessage>Belum ada peringkat untuk periode ini.</PanelMessage>}
          {items.slice(0, ROW_LIMIT).map((item) => (
            <div key={item.regionId} className="ls-well flex items-center gap-4 p-3.5">
              <span className={cn("ls-icon shrink-0 font-heading text-lg font-extrabold", TIER_METALS[item.tier])}>#{item.rank}</span>
              <div className="min-w-0">
                <h3 className="text-base font-bold leading-tight">{item.regionName}</h3>
                <p className="mt-0.5 text-xs leading-5 text-(--ink)/80">
                  {[LEAGUE_TIER_LABELS[item.tier], ...(item.score === undefined ? [] : [`Skor ${item.score}`]), ...(item.badges.length > 0 ? [item.badges.join(", ")] : [])].join(" · ")}
                </p>
              </div>
            </div>
          ))}
        </PanelBody>
      </div>
    </div>
  );
}
