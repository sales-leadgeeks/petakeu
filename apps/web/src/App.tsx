import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { CommandPalette } from "./components/CommandPalette";
import { useFocusTrap } from "./hooks/useFocusTrap";
import { useTheme } from "./hooks/useTheme";
import { useToast } from "./hooks/useToast";
import { AppLayout } from "./layouts/AppLayout";
import { Sidebar, type SidebarItem } from "./components/dashboard/Sidebar";
import { Topbar } from "./components/dashboard/Topbar";
import { MapRoute } from "./pages/MapRoute";
import { PageSkeleton } from "./components/dashboard/PageSkeleton";
import { normalizeAnalyticsPeriod } from "./components/analytics/analytics-utils";
import { appConfig } from "./config/app";
import { usePeriods } from "./hooks/usePeriods";
import { useAdminAccess, type UserRole } from "./lib/auth";
import { globalSearch, pickGlobalParams } from "./lib/global-params";
import { APP_ROUTES, canAccessRoute, getRouteByKey, getRouteByPath, type AppRouteDefinition, type AppRouteKey } from "./config/routes";

// Route-level code-splitting: `/map` (MapRoute) stays eager as the landing route;
// every other page is its own chunk, loaded on first navigation.
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage").then((m) => ({ default: m.AnalyticsPage })));
const ReportsPage = lazy(() => import("./pages/ReportsPage").then((m) => ({ default: m.ReportsPage })));
const UploadPage = lazy(() => import("./pages/UploadPage").then((m) => ({ default: m.UploadPage })));
const AboutPage = lazy(() => import("./pages/AboutPage").then((m) => ({ default: m.AboutPage })));
const ReportBuilderPage = lazy(() => import("./pages/ReportBuilderPage").then((m) => ({ default: m.ReportBuilderPage })));
const AuditLogInspector = lazy(() => import("./components/admin/AuditLogInspector").then((m) => ({ default: m.AuditLogInspector })));
const ApprovalsPage = lazy(() => import("./pages/admin/ApprovalsPage").then((m) => ({ default: m.ApprovalsPage })));
const TargetsPage = lazy(() => import("./pages/admin/TargetsPage").then((m) => ({ default: m.TargetsPage })));
const FiscalRulesPage = lazy(() => import("./pages/admin/FiscalRulesPage").then((m) => ({ default: m.FiscalRulesPage })));
const RegionScopesPage = lazy(() => import("./pages/admin/RegionScopesPage").then((m) => ({ default: m.RegionScopesPage })));
const RegionAliasesPage = lazy(() => import("./pages/admin/RegionAliasesPage").then((m) => ({ default: m.RegionAliasesPage })));

interface RouteGateProps {
  route: AppRouteDefinition;
  role: UserRole | null;
  children: ReactNode;
}

function ForbiddenRoute({ route }: Pick<RouteGateProps, "route">) {
  const location = useLocation();

  return (
    <section className="mx-auto flex max-w-2xl flex-col items-start justify-center gap-4 rounded-3xl border border-rose-200 bg-white p-8 shadow-sm" aria-labelledby="forbidden-route-title">
      <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-rose-700">Akses terbatas</p>
      <h1 id="forbidden-route-title" className="text-2xl font-bold tracking-tight text-slate-900">
        Anda tidak memiliki akses ke halaman ini
      </h1>
      <p className="text-sm leading-6 text-slate-600">
        Halaman <span className="font-semibold">{route.label}</span> membutuhkan peran {route.minimumRole} atau lebih tinggi. Minta akses dari administrator jika Anda perlu membuka halaman ini.
      </p>
      <Link to={{ pathname: "/map", search: location.search }} className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-800">
        Kembali ke peta
      </Link>
    </section>
  );
}

function RouteGate({ route, role, children }: RouteGateProps) {
  return canAccessRoute(role, route) ? <>{children}</> : <ForbiddenRoute route={route} />;
}

function PeriodsPendingShell({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return (
    <section className="flex min-h-[240px] flex-col items-center justify-center gap-3 rounded-3xl border border-slate-100 bg-white p-8 text-center shadow-sm" aria-live="polite">
      {failed ? (
        <>
          <p className="text-sm font-bold text-rose-600">Gagal memuat daftar periode.</p>
          <button type="button" onClick={onRetry} className="rounded-full bg-rose-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-rose-500">
            Coba lagi
          </button>
        </>
      ) : (
        <p className="text-sm font-semibold text-slate-500">Memuat daftar periode…</p>
      )}
    </section>
  );
}

function RootRedirect() {
  const location = useLocation();
  return <Navigate replace to={{ pathname: "/map", search: location.search }} />;
}

export default function App() {
  const { role } = useAdminAccess();
  const { theme, toggleTheme } = useTheme();
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isPublic = appConfig.publicMode || role === "public";
  const periodsQuery = usePeriods();
  const periods = useMemo(() => periodsQuery.data ?? [], [periodsQuery.data]);
  // `?period=` if it is a month with data (old `YYYY-Qn` links degrade to the
  // quarter's last month), else the newest month; undefined until loaded.
  const selectedPeriod = useMemo(() => {
    const requested = normalizeAnalyticsPeriod(searchParams.get("period") ?? undefined);
    return requested && periods.includes(requested) ? requested : periods[0];
  }, [periods, searchParams]);
  const selectedRegionName = searchParams.get("region");

  const { addToast } = useToast();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);
  const previousRole = useRef<UserRole | null>(role);
  const activeRoute = getRouteByPath(location.pathname);
  const activePage: AppRouteKey = activeRoute?.key ?? "map";
  const navigation = useMemo<SidebarItem[]>(
    () =>
      APP_ROUTES.filter((route) => canAccessRoute(role, route)).map((route) => ({
        key: route.key,
        label: route.label,
        icon: route.icon,
        section: route.section
      })),
    [role]
  );

  // Replace an unknown/legacy `?period=` once the period list is known.
  useEffect(() => {
    if (!periodsQuery.isSuccess) return;
    const period = searchParams.get("period");
    if (!period || period === selectedPeriod) return;
    const nextParams = new URLSearchParams(searchParams);
    if (selectedPeriod) {
      nextParams.set("period", selectedPeriod);
    } else {
      nextParams.delete("period");
    }
    setSearchParams(nextParams, { replace: true });
  }, [periodsQuery.isSuccess, searchParams, selectedPeriod, setSearchParams]);

  const updatePeriod = useCallback(
    (period: string) => {
      if (!periods.includes(period)) return;
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set("period", period);
      setSearchParams(nextParams);
    },
    [periods, searchParams, setSearchParams]
  );

  const navigateToRoute = useCallback(
    (key: string) => {
      const route = APP_ROUTES.find((candidate) => candidate.key === key);
      if (!route || !canAccessRoute(role, route)) return;
      setMobileSidebarOpen(false);
      navigate({ pathname: route.path, search: globalSearch(location.search) });
    },
    [location.search, navigate, role]
  );

  // The trap focuses the first drawer control on open and, on close, refocuses whatever was
  // focused when it opened (the Topbar toggle).
  useFocusTrap(mobileDrawerRef, {
    active: mobileSidebarOpen,
    onEscape: () => setMobileSidebarOpen(false)
  });

  useEffect(() => {
    const roleChanged = previousRole.current !== role;
    previousRole.current = role;
    if (!roleChanged || !activeRoute || canAccessRoute(role, activeRoute)) return;

    navigate({ pathname: "/map", search: globalSearch(location.search) }, { replace: true });
  }, [activeRoute, location.search, navigate, role]);

  // Global ⌘K / Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleCommandPaletteNavigate = useCallback(
    (path: string) => {
      setCommandPaletteOpen(false);
      const target = new URL(path, window.location.origin);
      // Carry only the app-wide params; the target's own params win (e.g. `/map?region=X`).
      const nextParams = pickGlobalParams(location.search);
      const targetParams = new URLSearchParams(target.search);
      for (const key of new Set(targetParams.keys())) {
        nextParams.delete(key);
        for (const value of targetParams.getAll(key)) {
          nextParams.append(key, value);
        }
      }
      const search = nextParams.toString();
      navigate({ pathname: target.pathname, search: search ? `?${search}` : "" });
    },
    [location.search, navigate]
  );

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 transition-colors selection:bg-emerald-500/30 dark:bg-slate-950 dark:text-slate-100 dark:selection:text-emerald-300">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-emerald-700 focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-white"
      >
        Lewati ke konten utama
      </a>
      <AppLayout
        sidebar={
          <div className="hidden lg:block h-full" data-testid="desktop-sidebar-wrapper">
            <Sidebar
              items={navigation}
              activeKey={activePage}
              onSelect={navigateToRoute}
              collapsed={sidebarCollapsed}
              onCollapsedChange={setSidebarCollapsed}
            />
          </div>
        }
        topbar={
          <Topbar
            title={activeRoute?.title ?? getRouteByKey("map").title}
            period={selectedPeriod}
            periods={periods}
            role={role}
            onPeriodChange={updatePeriod}
            onToggleSidebar={() => setMobileSidebarOpen((prev) => !prev)}
            isMobileSidebarOpen={mobileSidebarOpen}
            onOpenCommandPalette={() => setCommandPaletteOpen(true)}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
        }
      >
        <div className="relative h-full w-full overflow-hidden">
          {mobileSidebarOpen && (
            <button
              type="button"
              aria-label="Tutup menu navigasi"
              tabIndex={-1}
              className="fixed inset-0 z-40 cursor-default bg-slate-950/80 backdrop-blur-md lg:hidden"
              onClick={() => setMobileSidebarOpen(false)}
            />
          )}
          <div
            ref={mobileDrawerRef}
            data-testid="mobile-sidebar-drawer"
            {...(mobileSidebarOpen ? { role: "dialog", "aria-modal": true, "aria-label": "Menu navigasi" } : {})}
            inert={!mobileSidebarOpen}
            className={`fixed inset-y-0 left-0 z-50 w-72 transform border-r border-slate-800 bg-slate-950 text-slate-100 shadow-2xl transition-transform lg:hidden ${
              mobileSidebarOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <Sidebar
              items={navigation}
              activeKey={activePage}
              onSelect={navigateToRoute}
              collapsed={false}
              onCollapsedChange={() => setMobileSidebarOpen(false)}
            />
          </div>
          {/* Only the routed page suspends; Topbar/Sidebar live outside and never unmount.
              Keyed by pathname so each route gets a fresh boundary: router navigations run in a
              transition, which would otherwise keep the previous page on screen instead of the skeleton. */}
          <Suspense key={location.pathname} fallback={<PageSkeleton />}>
            <Routes>
              <Route path="/" element={<RootRedirect />} />
              <Route
                path="/map"
                element={
                  <RouteGate route={getRouteByKey("map")} role={role}>
                    <MapRoute
                      period={selectedPeriod}
                      isPublic={isPublic}
                      periodsStatus={periodsQuery.status}
                      selectedRegionName={selectedRegionName}
                      onRetry={() => {
                        void periodsQuery.refetch();
                      }}
                      onToast={addToast}
                    />
                  </RouteGate>
                }
              />
              <Route
                path="/analytics"
                element={
                  <RouteGate route={getRouteByKey("analytics")} role={role}>
                    {periodsQuery.isSuccess ? (
                      // AnalyticsPage copies `period` into state once; remount it per period.
                      <AnalyticsPage key={selectedPeriod ?? "none"} period={selectedPeriod} />
                    ) : (
                      <PeriodsPendingShell failed={periodsQuery.isError} onRetry={() => void periodsQuery.refetch()} />
                    )}
                  </RouteGate>
                }
              />
              <Route
                path="/reports"
                element={
                  <RouteGate route={getRouteByKey("reports")} role={role}>
                    <ReportsPage period={selectedPeriod} isPublic={isPublic} onToast={addToast} />
                  </RouteGate>
                }
              />
              <Route
                path="/uploads"
                element={
                  <RouteGate route={getRouteByKey("upload")} role={role}>
                    <UploadPage />
                  </RouteGate>
                }
              />
              <Route
                path="/about"
                element={
                  <RouteGate route={getRouteByKey("about")} role={role}>
                    <AboutPage />
                  </RouteGate>
                }
              />
              <Route
                path="/admin/audit"
                element={
                  <RouteGate route={getRouteByKey("audit")} role={role}>
                    <AuditLogInspector />
                  </RouteGate>
                }
              />
              <Route
                path="/admin/report-builder"
                element={
                  <RouteGate route={getRouteByKey("report-builder")} role={role}>
                    <ReportBuilderPage />
                  </RouteGate>
                }
              />
              <Route
                path="/admin/approvals"
                element={
                  <RouteGate route={getRouteByKey("approvals")} role={role}>
                    <ApprovalsPage />
                  </RouteGate>
                }
              />
              <Route
                path="/admin/targets"
                element={
                  <RouteGate route={getRouteByKey("targets")} role={role}>
                    <TargetsPage />
                  </RouteGate>
                }
              />
              <Route
                path="/admin/fiscal-rules"
                element={
                  <RouteGate route={getRouteByKey("fiscal-rules")} role={role}>
                    <FiscalRulesPage />
                  </RouteGate>
                }
              />
              <Route
                path="/admin/region-scopes"
                element={
                  <RouteGate route={getRouteByKey("region-scopes")} role={role}>
                    <RegionScopesPage />
                  </RouteGate>
                }
              />
              <Route
                path="/admin/region-aliases"
                element={
                  <RouteGate route={getRouteByKey("region-aliases")} role={role}>
                    <RegionAliasesPage />
                  </RouteGate>
                }
              />
              <Route path="*" element={<Navigate replace to={{ pathname: "/map", search: location.search }} />} />
            </Routes>
          </Suspense>
        </div>
      </AppLayout>
      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onNavigate={handleCommandPaletteNavigate}
      />
    </div>
  );
}
