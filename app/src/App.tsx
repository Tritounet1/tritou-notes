import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { RouteTitle } from "./hooks/usePageTitle";
import { AuthProvider } from "./components/AuthProvider";
import { Navigation } from "./components/Navigation";
import { MobileTabBar } from "./components/MobileTabBar";
import { QuickAddForm } from "./components/QuickAddForm";
import { Dialog } from "./components/Dialog";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { useAuth } from "./hooks/useAuth";
import { prefetch } from "./utils/prefetch";
import { preloadable } from "./utils/preloadable";
import { TextDocumentEditor } from "./editor/lazyEditor";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";

// Each page is its own chunk: a reader of a public page does not download CodeMirror,
// the scraping pages or the admin screens.
const AdminAuthPage = preloadable(() => import("./AdminAuthPage"), (module) => module.AdminAuthPage);
const Dashboard = preloadable(() => import("./Dashboard"), (module) => module.Dashboard);
const DocumentPage = preloadable(() => import("./DocumentPage"), (module) => module.DocumentPage);
const InstancesScrapePage = preloadable(() => import("./InstancesScrapePage"), (module) => module.InstancesScrapePage);
const Loginpage = preloadable(() => import("./LoginPage"), (module) => module.Loginpage);
const RegisterPage = preloadable(() => import("./RegisterPage"), (module) => module.RegisterPage);
const ScraperPage = preloadable(() => import("./ScraperPage"), (module) => module.ScraperPage);
const ScrapersPage = preloadable(() => import("./ScrapersPage"), (module) => module.ScrapersPage);
const ScrapingSchedulerPage = preloadable(() => import("./ScrapingSchedulerPage"), (module) => module.ScrapingSchedulerPage);
const ScrapingSchedulersPage = preloadable(() => import("./ScrapingSchedulersPage"), (module) => module.ScrapingSchedulersPage);
const UserPage = preloadable(() => import("./UserPage"), (module) => module.UserPage);
const UsersPage = preloadable(() => import("./UsersPage"), (module) => module.UsersPage);
const SettingsPage = preloadable(() => import("./SettingsPage"), (module) => module.SettingsPage);
const TrashPage = preloadable(() => import("./TrashPage"), (module) => module.TrashPage);
const TodayPage = preloadable(() => import("./TodayPage"), (module) => module.TodayPage);
const QuickAddPage = preloadable(() => import("./QuickAddPage"), (module) => module.QuickAddPage);
const GraphPage = preloadable(() => import("./GraphPage"), (module) => module.GraphPage);
const AssistantPage = preloadable(() => import("./AssistantPage"), (module) => module.AssistantPage);
const ReviewPage = preloadable(() => import("./ReviewPage"), (module) => module.ReviewPage);
const SharePage = preloadable(() => import("./SharePage"), (module) => module.SharePage);

/**
 * The chunk of the page being opened starts downloading with the app, in parallel with the
 * session check (/auth/me), instead of after it; so does a document's data.
 */
const ROUTE_CHUNKS: [RegExp, { preload: () => Promise<unknown> }][] = [
  [/^\/(dashboard)?$/, Dashboard],
  [/^\/document\//, DocumentPage],
  [/^\/instances/, InstancesScrapePage],
  [/^\/login/, Loginpage],
  [/^\/register/, RegisterPage],
  [/^\/admin-auth/, AdminAuthPage],
  [/^\/scraper\//, ScraperPage],
  [/^\/scrapers/, ScrapersPage],
  [/^\/scraping-scheduler\//, ScrapingSchedulerPage],
  [/^\/scraping-schedulers/, ScrapingSchedulersPage],
  [/^\/user\//, UserPage],
  [/^\/users/, UsersPage],
  [/^\/settings/, SettingsPage],
  [/^\/assistant/, AssistantPage],
  [/^\/trash/, TrashPage],
  [/^\/today/, TodayPage],
  [/^\/review/, ReviewPage],
  [/^\/share/, SharePage],
  [/^\/graph/, GraphPage],
  [/^\/quick-add/, QuickAddPage],
];
void ROUTE_CHUNKS.find(([pattern]) => pattern.test(window.location.pathname))?.[1].preload().catch(() => {});
const openedDocument = window.location.pathname.match(/^\/document\/(\d+)/)?.[1];
if (openedDocument) {
  prefetch(`/api/documents/${openedDocument}`);
  void TextDocumentEditor.preload().catch(() => {});
}

const CommandPalette = lazy(() => import("./components/CommandPalette").then((module) => ({ default: module.CommandPalette })));

// One DocumentPage per document: switching between sub-pages remounts it, which
// flushes the previous page's pending save instead of mixing the two pages' state.
const DocumentRoute = () => <DocumentPage key={useParams().id} />;

// Signed-in pages sit on a white "paper" sheet next to the sidebar; auth pages get the bare frame.
const Shell = ({ children }: { children: ReactNode }) => {
  const { isAuthenticated } = useAuth();
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Alt+Shift+T anywhere: add a task without leaving the page.
  const [quickAdd, setQuickAdd] = useState(false);
  useEffect(() => {
    if (!isAuthenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.code === "KeyT") {
        e.preventDefault();
        setQuickAdd(true);
      }
    };
    const onOpen = () => setQuickAdd(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("tritou:quick-add", onOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("tritou:quick-add", onOpen);
    };
  }, [isAuthenticated]);
  // Below 840px the sidebar is a drawer opened from the top bar.
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    if (!navOpen) return;
    const onKeyDown = (e: KeyboardEvent) => e.key === "Escape" && setNavOpen(false);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navOpen]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAuthenticated]);

  // The other pages load in the background once the first one is shown: following a link
  // then never waits for a chunk.
  useEffect(() => {
    if (!isAuthenticated) return;
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 1500));
    idle(() => ROUTE_CHUNKS.forEach(([, page]) => void page.preload().catch(() => {})));
  }, [isAuthenticated]);

  if (!isAuthenticated) return <>{children}</>;
  return (
    <div className="min-h-screen flex flex-wrap items-start">
      <header className="sticky top-0 z-30 flex w-full items-center justify-between gap-2 border-b border-line-soft bg-paper/95 px-3 py-2 backdrop-blur min-[840px]:hidden">
        <button type="button" onClick={() => setNavOpen(true)} aria-label="Ouvrir le menu" aria-expanded={navOpen} aria-controls="app-sidebar" className="icon-btn">
          <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round"><path d="M4 7h16M4 12h10M4 17h16" /></svg>
        </button>
        <span className="font-display text-base font-bold tracking-tight text-ink">Tritou Notes</span>
        <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Rechercher" className="icon-btn">
          <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5" /></svg>
        </button>
      </header>
      {navOpen && <div aria-hidden="true" onClick={() => setNavOpen(false)} className="fixed inset-0 z-40 bg-ink/30 min-[840px]:hidden" />}
      <div
        id="app-sidebar"
        // Choosing a link closes the drawer.
        onClick={(e) => (e.target as HTMLElement).closest("a") && setNavOpen(false)}
        className={`min-w-0 max-w-full min-[840px]:w-[256px] min-[840px]:flex-none min-[840px]:sticky min-[840px]:top-0 min-[840px]:h-screen ${
          navOpen ? "max-[839px]:fixed max-[839px]:inset-y-0 max-[839px]:left-0 max-[839px]:z-50 max-[839px]:w-[min(300px,85vw)] max-[839px]:bg-frame max-[839px]:shadow-xl" : "max-[839px]:hidden"
        }`}
      >
        <Navigation onSearch={() => { setNavOpen(false); setPaletteOpen(true); }} />
      </div>
      <main className="paper flex-[999_1_560px] min-w-0 m-2.5 min-h-[calc(100vh-20px)] overflow-hidden max-[839px]:m-0 max-[839px]:mb-[calc(56px+env(safe-area-inset-bottom))] max-[839px]:min-h-[calc(100dvh-55px-56px-env(safe-area-inset-bottom))] max-[839px]:rounded-none max-[839px]:shadow-none">{children}</main>
      <MobileTabBar onMenu={() => setNavOpen(true)} />
      {quickAdd && (
        <Dialog onClose={() => setQuickAdd(false)} className="modal flex max-w-lg flex-col gap-4 p-6" labelledBy="quick-add-title">
          <h2 id="quick-add-title" className="section-title">Ajouter une tâche</h2>
          <QuickAddForm />
        </Dialog>
      )}
      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette onClose={() => setPaletteOpen(false)} />
        </Suspense>
      )}
    </div>
  );
};

export const App = () => {
  return (
    <AuthProvider>
      <BrowserRouter>
        <RouteTitle />
        <Shell>
        <Suspense fallback={<p className="py-24 text-center text-muted">Chargement…</p>}>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/login" element={<Loginpage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/admin-auth" element={<AdminAuthPage />} />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            }
          />
          <Route path="/document/:id" element={<DocumentRoute />} />
          <Route
            path="/scrapers"
            element={
              <ProtectedRoute>
                <ScrapersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/scraper/:id"
            element={
              <ProtectedRoute>
                <ScraperPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/instances"
            element={
              <ProtectedRoute>
                <InstancesScrapePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/scraping-schedulers"
            element={
              <ProtectedRoute>
                <ScrapingSchedulersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/scraping-scheduler/:id"
            element={
              <ProtectedRoute>
                <ScrapingSchedulerPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/users"
            element={
              <ProtectedRoute>
                <UsersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/user/:id"
            element={
              <ProtectedRoute>
                <UserPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/assistant"
            element={
              <ProtectedRoute>
                <AssistantPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/quick-add"
            element={
              <ProtectedRoute>
                <QuickAddPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/graph"
            element={
              <ProtectedRoute>
                <GraphPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/today"
            element={
              <ProtectedRoute>
                <TodayPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/share"
            element={
              <ProtectedRoute>
                <SharePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/review"
            element={
              <ProtectedRoute>
                <ReviewPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/trash"
            element={
              <ProtectedRoute>
                <TrashPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <ProtectedRoute>
                <SettingsPage />
              </ProtectedRoute>
            }
          />
        </Routes>
        </Suspense>
        </Shell>
      </BrowserRouter>
    </AuthProvider>
  );
};
