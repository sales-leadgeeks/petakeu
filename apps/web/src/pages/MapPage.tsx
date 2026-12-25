import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, FileText, UploadCloud } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { formatPeriod, formatUpdatedAt } from "../components/analytics/analytics-utils";
import { YtdTargetGauge } from "../components/analytics/YtdTargetGauge";
import { AlertBanner } from "../components/dashboard/AlertBanner";
import { SavedViewsMenu } from "../components/dashboard/SavedViewsMenu";
import { StartCard } from "../components/help/StartCard";
import { AchievementPanel } from "../components/map/AchievementPanel";
import { DataStatusPanel } from "../components/map/DataStatusPanel";
import { DefisitWatchPanel } from "../components/map/DefisitWatchPanel";
import { FiscalRankingPanel } from "../components/map/FiscalRankingPanel";
import { KpiRow } from "../components/map/KpiRow";
import { LeaguePanel } from "../components/map/LeaguePanel";
import { MapCard } from "../components/map/MapCard";
import { PILL_BUTTON } from "../components/map/MapPanel";
import { toRegionStat, type MapStatus, type RegionStat } from "../components/map/region-stat";
import { hasMinimumRouteRole } from "../config/routes";
import { useMonthOverview } from "../hooks/useAnalytics";
import { useIntro } from "../hooks/useIntro";
import { useLeague, useWatchlist } from "../hooks/useMapPanels";
import { useRegions } from "../hooks/useRegions";
import { useAuth } from "../lib/auth";
import { lastContact } from "../lib/kept-data";
import { cn } from "../lib/utils";
import { refreshRevenueQueries } from "../lib/revenue-queries";
import { PressRing } from "../components/ui/PressRing";
import { ScopeNotice } from "../components/ui/ScopeNotice";

import type { LegendItem } from "../components/dashboard/LegendCard";
import type { MapViewState } from "../hooks/useMapView";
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
  mapView: MapViewState;
}

const ALL_TYPES: string[] = [];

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
  onRetry,
  mapView
}: MapPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { role, status: session } = useAuth();
  const canUpload = hasMinimumRouteRole(role, "operator");
  const canReport = hasMinimumRouteRole(role, "viewer");
  const intro = useIntro();
  // Whoever was here before most likely gets the buttons back in a moment, so their place is kept.
  const [expectsButtons] = useState(() => Boolean(lastContact()?.user));

  // Inside a province every panel is about that province.
  const provinceIds = useMemo(() => (mapView.parent ? [mapView.parent] : undefined), [mapView.parent]);
  const analytics = useMonthOverview(period, revenueTypes, { enabled: !isPublic, provinceIds, comparison: mapView.comparison });
  const watchlist = useWatchlist(period, { revenueTypes, provinceIds });
  const league = useLeague(period, { revenueTypes, provinceIds });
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
  const comparison = isPublic || status !== "success" ? undefined : featureCollection?.metadata.comparison;
  const parentName = mapView.parent ? featureCollection?.metadata.parent?.name ?? provinces.data?.find((province) => province.id === mapView.parent)?.name ?? "Provinsi" : null;
  const area = parentName ?? (provinces.data ? `${provinces.data.length} provinsi` : "—");
  const lastLoaded = dataUpdatedAt > 0 ? formatUpdatedAt(new Date(dataUpdatedAt).toISOString()) : null;
  const panel = { status, onRetry };

  /** The cards land in reading order. A frame around each, because a card with sheets behind it must not move itself. */
  const landing = (order: number, children: ReactNode) => (
    <div className={cn("isolate min-w-0", intro && "is-landing")} style={{ "--i": order } as CSSProperties}>{children}</div>
  );
  const watch = <DefisitWatchPanel {...panel} watchlist={watchlist} onOpenDetails={isPublic ? undefined : () => openPage("/analytics")} />;
  const reportButton = canReport && (
    <button
      type="button"
      onClick={() => openPage("/reports")}
      aria-label="Buka halaman laporan untuk periode ini"
      className={canUpload ? PILL_BUTTON : "ls-btn is-compact inline-flex items-center gap-2 text-sm"}
    >
      <FileText className="h-4 w-4" aria-hidden="true" />
      <span>Buat Laporan</span>
    </button>
  );

  return (
    <div className="mx-auto max-w-[100rem] space-y-7">
      <ScopeNotice />
      <div>
        <h1 className="font-heading text-[clamp(2.25rem,4.4vw,3.5rem)] font-bold leading-[1.02] tracking-[-0.035em]">
          Dasbor Intelijen Fiskal <em className="ls-ink word-serif">Daerah</em>
        </h1>
        <div className="mt-3 flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
          <p className="max-w-xl text-base leading-6 text-(--ink)/80">
            Realisasi penerimaan kabupaten/kota, bagian provinsi, dan setoran bersih {isPublic ? "dari data yang sudah dipublikasikan" : "dari unggahan yang sudah dikonfirmasi"}.
          </p>
          <div className={cn("flex shrink-0 flex-wrap items-center gap-3", session === "loading" && expectsButtons && "min-h-25 sm:min-h-11")}>
            {canUpload && (
              <PressRing>
                <button type="button" onClick={() => openPage("/uploads")} className="ls-btn is-compact inline-flex items-center gap-2 text-sm">
                  <UploadCloud className="h-4.5 w-4.5" aria-hidden="true" />
                  <span>Unggah Data</span>
                </button>
              </PressRing>
            )}
            {canUpload ? reportButton : reportButton && <PressRing>{reportButton}</PressRing>}
            <SavedViewsMenu page="map" isPublic={isPublic} />
          </div>
        </div>
      </div>

      <StartCard />

      {/* New red IRF alerts (viewer+ only; the banner gates itself on role) */}
      <AlertBanner isPublic={isPublic} />

      {staleError && (
        <div role="alert" data-testid="map-stale-banner" className="ls-card flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm font-medium [--r:26px]">
          <span className="flex items-center gap-3.5">
            <span className="ls-icon is-small shrink-0 [--a:#ffe08a] [--b:#ffa94d]" aria-hidden="true"><AlertTriangle className="h-4.5 w-4.5" /></span>
            Pembaruan gagal; menampilkan data sebelumnya{lastLoaded ? ` (data terakhir berhasil dimuat: ${lastLoaded})` : ""}.
          </span>
          <button type="button" onClick={onRetry} className="ls-well ls-pill min-h-11 px-5 text-sm font-semibold">
            Coba lagi
          </button>
        </div>
      )}

      {/* On every screen in the order in which it is read: the total, where it comes from, then the details. */}
      <div className="flex flex-col gap-7" data-testid="map-layout">
        <KpiRow
          status={status}
          isPublic={isPublic}
          totals={totals}
          comparison={comparison}
          area={area}
          periodLabel={periodLabel}
          title={staleError && lastLoaded ? `Data terakhir berhasil dimuat: ${lastLoaded}` : undefined}
          intro={intro}
        />
        {landing(2,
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
            mapView={mapView}
            parentName={parentName}
            onRetry={onRetry}
            onUpload={canUpload ? () => openPage("/uploads") : undefined}
          />
        )}
        {landing(3, <DataStatusPanel periodLabel={periodLabel} totals={totals} dataUpdatedAt={dataUpdatedAt} onReload={() => void refreshRevenueQueries(queryClient)} />)}
        {!isPublic && landing(4, <FiscalRankingPanel {...panel} analytics={analytics} periodLabel={periodLabel} />)}
        {/* Room above for the sheets behind the league. */}
        <div className={cn("grid gap-x-7 gap-y-11 pt-4", isPublic ? "items-start md:grid-cols-2" : "xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]")}>
          {isPublic
            ? landing(4, watch)
            : landing(5,
              <div className="ls-well grid h-full content-center gap-x-10 gap-y-8 p-6 [--r:42px] sm:p-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
                <AchievementPanel {...panel} analytics={analytics} periodLabel={periodLabel} />
                {analytics.data && !analytics.isPlaceholderData && <YtdTargetGauge yearToDate={analytics.data.yearToDate} />}
              </div>
            )}
          {landing(6, <LeaguePanel {...panel} league={league} />)}
        </div>
        {!isPublic && landing(7, watch)}
      </div>
    </div>
  );
}
