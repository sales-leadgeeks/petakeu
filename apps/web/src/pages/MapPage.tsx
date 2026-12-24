import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, FileText, UploadCloud } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { formatPeriod, formatUpdatedAt } from "../components/analytics/analytics-utils";
import { YtdTargetGauge } from "../components/analytics/YtdTargetGauge";
import { AlertBanner } from "../components/dashboard/AlertBanner";
import { SavedViewsMenu } from "../components/dashboard/SavedViewsMenu";
import { AchievementPanel } from "../components/map/AchievementPanel";
import { DataStatusPanel } from "../components/map/DataStatusPanel";
import { DefisitWatchPanel } from "../components/map/DefisitWatchPanel";
import { FiscalRankingPanel } from "../components/map/FiscalRankingPanel";
import { KpiRow } from "../components/map/KpiRow";
import { LeaguePanel } from "../components/map/LeaguePanel";
import { MapCard } from "../components/map/MapCard";
import { toRegionStat, type MapStatus, type RegionStat } from "../components/map/region-stat";
import { hasMinimumRouteRole } from "../config/routes";
import { useMonthOverview } from "../hooks/useAnalytics";
import { useLeague, useWatchlist } from "../hooks/useMapPanels";
import { useRegions } from "../hooks/useRegions";
import { useAdminAccess } from "../lib/auth";

import type { LegendItem } from "../components/dashboard/LegendCard";
import type { ClassificationMethod } from "../lib/classify";
import type { ChoroplethResponse } from "../types/geo";

export type { MapStatus } from "../components/map/region-stat";

interface MapPageProps {
  period: string | undefined;
  isPublic: boolean;
  status: MapStatus;
  featureCollection: ChoroplethResponse | null;
  /** `dataUpdatedAt` of the choropleth query (ms epoch, 0 when never fetched). */
  dataUpdatedAt: number;
  /** The last background refetch failed; the map still shows the previous successful data. */
  staleError?: boolean;
  /** Classification currently applied to `featureCollection`/`legend`. */
  classification?: ClassificationMethod;
  onClassificationChange?: (method: ClassificationMethod) => void;
  /** Set when the Kuantil | Jenks switch must be disabled (public role). */
  classificationDisabledReason?: string | null;
  revenueTypes?: string[];
  onRevenueTypesChange?: (types: string[]) => void;
  legend: LegendItem[];
  legendHighlight: LegendItem | null;
  /** Region name from the URL. */
  selectedRegionName: string | null;
  onHoverLegend: (item: LegendItem | null) => void;
  onRetry: () => void;
}

const ALL_TYPES: string[] = [];
const REFRESHED_QUERIES = ["periods", "choropleth", "watchlist", "league", "analytics-overview"];

export function MapPage({
  period,
  isPublic,
  status,
  featureCollection,
  dataUpdatedAt,
  staleError = false,
  classification = "quantile",
  onClassificationChange,
  classificationDisabledReason = null,
  revenueTypes = ALL_TYPES,
  onRevenueTypesChange = () => undefined,
  legend,
  legendHighlight,
  selectedRegionName,
  onHoverLegend,
  onRetry
}: MapPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { role } = useAdminAccess();
  const canUpload = hasMinimumRouteRole(role, "operator");
  const canReport = hasMinimumRouteRole(role, "viewer");

  const analytics = useMonthOverview(period, revenueTypes, { enabled: !isPublic });
  const watchlist = useWatchlist(period, revenueTypes);
  const league = useLeague(period, revenueTypes);
  const provinces = useRegions({ level: "province" });

  const regions = useMemo(
    () => new Map((featureCollection?.features ?? []).map((feature) => [feature.properties.name, toRegionStat(feature.properties)] as const)),
    [featureCollection]
  );
  const selectedName = selectedRegionName && regions.has(selectedRegionName) ? selectedRegionName : null;
  const [hoveredRegion, setHoveredRegion] = useState<RegionStat | null>(null);
  useEffect(() => setHoveredRegion(null), [regions]);
  // Without a choice the info card describes the largest region; the public has no values, so the first.
  const largestRegion = useMemo(() => {
    let largest: RegionStat | null = null;
    for (const region of regions.values()) {
      if (!largest || (region.value ?? -1) > (largest.value ?? -1)) largest = region;
    }
    return largest;
  }, [regions]);
  const activeRegion = hoveredRegion ?? (selectedName ? regions.get(selectedName)! : largestRegion);

  const openPage = (pathname: string) => navigate({ pathname, search: location.search });
  const selectRegion = useCallback(
    (name: string | null) => {
      const params = new URLSearchParams(location.search);
      if (name) params.set("region", name);
      else params.delete("region");
      setHoveredRegion(null);
      navigate({ pathname: location.pathname, search: params.toString() });
    },
    [location.pathname, location.search, navigate]
  );

  const periodLabel = formatPeriod(period);
  const totals = status === "success" ? featureCollection?.metadata.totals : undefined;
  const yoyGrowth = !isPublic && status === "success" && !analytics.isPlaceholderData ? analytics.data?.yoyComparison.growthPercentage ?? null : null;
  const provinceCount = provinces.data ? `${provinces.data.length} provinsi` : "—";
  const lastLoaded = dataUpdatedAt > 0 ? formatUpdatedAt(new Date(dataUpdatedAt).toISOString()) : null;
  const panel = { status, onRetry };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 tracking-tight font-['Outfit'] dark:text-slate-100">Dasbor Intelijen Fiskal Daerah</h1>
          <p className="text-sm text-slate-500 font-medium mt-1 dark:text-slate-400">
            Realisasi penerimaan kabupaten/kota, bagian provinsi, dan setoran bersih {isPublic ? "dari data yang sudah dipublikasikan" : "dari unggahan yang sudah dikonfirmasi"}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SavedViewsMenu page="map" isPublic={isPublic} />
          {canUpload && (
            <button
              type="button"
              onClick={() => openPage("/uploads")}
              className="rounded-full bg-brand-primary hover:bg-brand-primary-active text-white px-5 py-2.5 text-sm font-semibold shadow-xs transition active:scale-95 flex items-center gap-2"
            >
              <UploadCloud className="h-4 w-4" aria-hidden="true" />
              <span>Unggah Data</span>
            </button>
          )}
          {canReport && (
            <button
              type="button"
              onClick={() => openPage("/reports")}
              aria-label="Buka halaman laporan untuk periode ini"
              className="rounded-full border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-5 py-2.5 text-sm font-semibold shadow-xs transition active:scale-95 flex items-center gap-2 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              <FileText className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Buat Laporan</span>
            </button>
          )}
        </div>
      </div>

      {/* New red IRF alerts (viewer+ only; the banner gates itself on role) */}
      <AlertBanner isPublic={isPublic} />

      {staleError && (
        <div
          role="alert"
          data-testid="map-stale-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            Pembaruan gagal; menampilkan data sebelumnya{lastLoaded ? ` (data terakhir berhasil dimuat: ${lastLoaded})` : ""}.
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full border border-amber-300 bg-white px-3 py-1 font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-100"
          >
            Coba lagi
          </button>
        </div>
      )}

      {/* Below lg the map card is lifted above the KPI cards (the main grid and its
          left column use display: contents so the card becomes a flex item here). */}
      <div className="flex flex-col gap-6" data-testid="map-layout">
        <KpiRow
          status={status}
          isPublic={isPublic}
          totals={totals}
          yoyGrowth={yoyGrowth}
          provinceCount={provinceCount}
          periodLabel={periodLabel}
          title={staleError && lastLoaded ? `Data terakhir berhasil dimuat: ${lastLoaded}` : undefined}
        />
        <div className="contents lg:grid lg:grid-cols-12 lg:gap-5">
          <div className="contents lg:block lg:col-span-6 lg:space-y-5">
            <MapCard
              status={status}
              data={featureCollection}
              regions={regions}
              isPublic={isPublic}
              period={period}
              periodLabel={periodLabel}
              legend={legend}
              legendHighlight={legendHighlight}
              onHoverLegend={onHoverLegend}
              classification={classification}
              onClassificationChange={onClassificationChange}
              classificationDisabledReason={classificationDisabledReason}
              revenueTypes={revenueTypes}
              onRevenueTypesChange={onRevenueTypesChange}
              activeRegion={activeRegion}
              selectedRegionName={selectedName}
              onRegionHover={setHoveredRegion}
              onSelectRegion={selectRegion}
              onRetry={onRetry}
              onUpload={canUpload ? () => openPage("/uploads") : undefined}
            />
            {!isPublic && <FiscalRankingPanel {...panel} analytics={analytics} periodLabel={periodLabel} />}
          </div>
          <div className="lg:col-span-3 space-y-5">
            <DefisitWatchPanel {...panel} watchlist={watchlist} onOpenDetails={isPublic ? undefined : () => openPage("/analytics")} />
            {!isPublic && <AchievementPanel {...panel} analytics={analytics} periodLabel={periodLabel} />}
            {!isPublic && analytics.data && !analytics.isPlaceholderData && <YtdTargetGauge yearToDate={analytics.data.yearToDate} />}
          </div>
          <div className="lg:col-span-3 space-y-5">
            <LeaguePanel {...panel} league={league} />
            <DataStatusPanel
              periodLabel={periodLabel}
              totals={totals}
              dataUpdatedAt={dataUpdatedAt}
              onReload={() => REFRESHED_QUERIES.forEach((key) => void queryClient.invalidateQueries({ queryKey: [key] }))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
