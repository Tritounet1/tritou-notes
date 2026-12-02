import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiFetch } from "./api";
import { ActivityWidget, type DashboardNotification } from "./components/dashboard/ActivityWidget";
import { LiveWidget } from "./components/dashboard/LiveWidget";
import { PagesTable, type DashboardDocument } from "./components/dashboard/PagesTable";
import { ShortcutsWidget } from "./components/dashboard/ShortcutsWidget";
import { TodayWidget, type Agenda } from "./components/dashboard/TodayWidget";
import { useAuth } from "./hooks/useAuth";
import { useShortcuts } from "./hooks/useShortcuts";
import { NewMenu } from "./components/dashboard/NewMenu";
import { useDueCards } from "./utils/flashcards";
import { openDailyPage } from "./utils/dailyPage";
import { docTypeStyles } from "./utils/docTypes";
import { DOCUMENTS_CHANGED, notifyDocumentsChanged } from "./utils/documentEvents";
import { dueState } from "./utils/todos";
import type { ScrapingScheduler } from "./utils/schedulers";

// Home: a greeting with the day's summary, the day page and a « Nouveau » menu, then what to do (tasks), where to
// pick up (recent and starred pages), what moved (schedulers, notifications) and every page.

type DocType = DashboardDocument["type"];

const ICONS: Record<DocType | "daily" | "scrape", ReactNode> = {
  TEXT: <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6" />,
  EXCEL: <path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM3 10h18M3 15h18M9 4v16" />,
  TODO: <path d="M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm2 9 3 3 5-6" />,
  DATABASE: <path d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />,
  daily: <path d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 13h5M8 16h8" />,
  scrape: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />,
};

const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICONS[name]}
  </svg>
);

const CREATE_LABELS: Record<DocType, string> = { TEXT: "Page", TODO: "Liste de tâches", EXCEL: "Tableur", DATABASE: "Base de données" };

/** Cards due for revision: a call to review, in the side column. */
const ReviewCard = ({ due }: { due: number }) => (
  <section className="flex flex-col gap-3 rounded-[20px] bg-indigo-tint p-5 sm:p-6">
    <h2 className="font-display text-[19px] font-bold tracking-[-0.01em] text-ink">À réviser</h2>
    <p className="text-sm leading-relaxed text-ink-2">{plural(due, "carte")} {due > 1 ? "attendent" : "attend"} votre révision.</p>
    <Link to="/review" className="btn-ink min-h-11 self-start px-4 text-sm">Réviser</Link>
  </section>
);

const TITLES: Record<DocType, string> = { TEXT: "Sans titre", EXCEL: "Nouveau tableur", TODO: "Ma liste de tâches", DATABASE: "Nouvelle base" };

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

export const Dashboard = () => {
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();
  const shortcuts = useShortcuts();
  const [documents, setDocuments] = useState<DashboardDocument[]>([]);
  const [folders, setFolders] = useState<Map<number, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [agenda, setAgenda] = useState<Agenda | null>(null);
  const [schedulers, setSchedulers] = useState<ScrapingScheduler[]>([]);
  const [activity, setActivity] = useState<{ notifications: DashboardNotification[]; unread: number }>({ notifications: [], unread: 0 });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState("");

  const canCreate = hasPermission("createDocument");
  const canEdit = hasPermission("modifyDocument");
  const canScrape = hasPermission("accessInstancesScrapersPage");
  const seesSchedulers = hasPermission("accessScrapersPage");
  const canAsk = hasPermission("useAiChatBot");
  const dueCards = useDueCards(true);

  const loadDocuments = useCallback(() => {
    apiFetch("/api/documents")
      .then((res) => (res.ok ? res.json() : []))
      .then(setDocuments)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);
  const loadAgenda = useCallback(() => {
    apiFetch("/api/todos/agenda")
      .then((res) => (res.ok ? res.json() : { today: "", items: [] }))
      .then(setAgenda)
      .catch(() => setAgenda({ today: "", items: [] }));
  }, []);

  useEffect(() => {
    loadDocuments();
    loadAgenda();
    apiFetch("/api/folders")
      .then((res) => (res.ok ? res.json() : []))
      .then((list: { id: number; name: string }[]) => setFolders(new Map(list.map((folder) => [folder.id, folder.name]))))
      .catch(console.error);
    apiFetch("/api/notifications")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setActivity({ notifications: data.notifications ?? [], unread: data.unread ?? 0 }))
      .catch(() => undefined);
    window.addEventListener(DOCUMENTS_CHANGED, loadDocuments);
    return () => window.removeEventListener(DOCUMENTS_CHANGED, loadDocuments);
  }, [loadDocuments, loadAgenda]);

  useEffect(() => {
    if (!seesSchedulers) return;
    apiFetch("/api/scraping-schedulers")
      .then((res) => (res.ok ? res.json() : []))
      .then(setSchedulers)
      .catch(console.error);
  }, [seesSchedulers]);

  const create = async (type: DocType) => {
    setBusy(type);
    setError("");
    try {
      const res = await apiFetch("/api/documents", { method: "POST", body: JSON.stringify({ title: TITLES[type], type }) });
      if (!res.ok) throw new Error();
      const doc = await res.json();
      notifyDocumentsChanged();
      navigate(`/document/${doc.id}`);
    } catch {
      setError("La page n’a pas pu être créée.");
    } finally {
      setBusy(null);
    }
  };

  const openDaily = async () => {
    setBusy("daily");
    setError("");
    try {
      const { id } = await openDailyPage();
      notifyDocumentsChanged();
      navigate(`/document/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Page du jour indisponible.");
    } finally {
      setBusy(null);
    }
  };

  const markRead = (id?: number) =>
    setActivity((current) => ({
      notifications: current.notifications.map((item) => (id === undefined || item.id === id ? { ...item, read_at: item.read_at ?? new Date().toISOString() } : item)),
      unread: id === undefined ? 0 : Math.max(0, current.unread - (current.notifications.some((item) => item.id === id && !item.read_at) ? 1 : 0)),
    }));

  // The day in one line.
  const now = new Date();
  const greeting = now.getHours() >= 18 || now.getHours() < 5 ? "Bonsoir" : "Bonjour";
  const dateLine = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  const today = agenda?.today ?? "";
  const dueNow = (agenda?.items ?? []).filter((item) => item.todo.due && ["overdue", "today"].includes(dueState(item.todo.due, today))).length;
  const failing = schedulers.filter((s) => s.status === "ERROR" || (s.health?.failing ?? 0) > 0).length;
  const summary = [
    agenda && (dueNow ? plural(dueNow, "tâche") + " pour aujourd’hui" : "rien d’urgent aujourd’hui"),
    failing > 0 && `${plural(failing, "planificateur")} à surveiller`,
    activity.unread > 0 && plural(activity.unread, "notification") + (activity.unread > 1 ? " non lues" : " non lue"),
  ].filter(Boolean) as string[];

  const recents = shortcuts?.recents.length
    ? shortcuts.recents
    : [...documents].sort((a, b) => new Date(b.last_update).getTime() - new Date(a.last_update).getTime()).map((doc) => ({ ...doc, icon: doc.icon ?? null, cover: null }));
  const side = dueCards > 0 || (seesSchedulers && schedulers.length > 0) || activity.notifications.length > 0;

  const menuItem = (key: string, label: string, icon: keyof typeof ICONS, tone: string, run: () => void) => ({ key, label, icon: <Icon name={icon} />, tone, run });
  const groups = [
    ...(canCreate
      ? [{ label: "Créer", items: (["TEXT", "TODO", "EXCEL", "DATABASE"] as const).map((type) => menuItem(type, CREATE_LABELS[type], type, docTypeStyles[type].chip, () => void create(type))) }]
      : []),
    ...(canScrape ? [{ label: "Web", items: [menuItem("scrape", "Scraper une URL", "scrape", "bg-neon text-[#191917]", () => navigate("/instances"))] }] : []),
  ];

  return (
    <div className="mx-auto flex max-w-[1180px] flex-col gap-10 px-5 pt-10 pb-16 sm:px-10 sm:pt-14">
      <header className="flex flex-col gap-7">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5">
          <div className="flex min-w-0 flex-col gap-2.5">
            <span className="font-mono text-xs uppercase tracking-[0.12em] text-muted">{dateLine}</span>
            <h1 className="font-display text-[40px] font-bold leading-none tracking-[-0.035em] text-ink sm:text-[48px]">
              {greeting}
              {user && (
                <>
                  , <span className="highlight">{user.username}</span>
                </>
              )}
              .
            </h1>
            {summary.length > 0 && <p className="text-[15px] text-ink-2 first-letter:uppercase">{summary.join(" · ")}.</p>}
          </div>
          {(canCreate || canScrape) && (
            <div className="flex items-center gap-2.5">
              {canCreate && (
                <button type="button" onClick={() => void openDaily()} disabled={busy !== null} className="btn-secondary min-h-11 gap-2 px-4">
                  <Icon name="daily" />
                  {busy === "daily" ? "Ouverture…" : "Page du jour"}
                </button>
              )}
              {groups.length > 0 && <NewMenu groups={groups} busy={busy === "daily" ? null : busy} />}
            </div>
          )}
        </div>

        {canAsk && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const text = question.trim();
              navigate(text ? `/assistant?prompt=${encodeURIComponent(text)}` : "/assistant");
            }}
            className="flex max-w-[720px] items-center gap-3 rounded-2xl border border-line-strong bg-paper-warm py-2 pr-2 pl-5 transition focus-within:border-indigo focus-within:ring-4 focus-within:ring-indigo-tint"
          >
            <span aria-hidden="true" className="text-indigo">✦</span>
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Demander à l’assistant (résumer, créer, chercher…)"
              aria-label="Demander à l’assistant"
              className="min-w-0 flex-1 bg-transparent py-2 text-[15px] text-ink outline-none placeholder:text-muted/80"
            />
            <button type="submit" className="btn-ink min-h-10 px-4 text-sm">Demander</button>
          </form>
        )}
        {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      </header>

      <div className={`grid items-start gap-8 ${side ? "lg:grid-cols-[minmax(0,1fr)_340px]" : ""}`}>
        <div className="flex min-w-0 flex-col gap-8">
          <TodayWidget agenda={agenda} canEdit={canEdit} onChange={loadAgenda} />
          <ShortcutsWidget recents={recents} favorites={shortcuts?.favorites ?? []} />
        </div>
        {side && (
          <div className="flex min-w-0 flex-col gap-5">
            {dueCards > 0 && <ReviewCard due={dueCards} />}
            {seesSchedulers && schedulers.length > 0 && <LiveWidget schedulers={schedulers} />}
            {activity.notifications.length > 0 && <ActivityWidget notifications={activity.notifications} unread={activity.unread} onRead={markRead} />}
          </div>
        )}
      </div>

      <PagesTable documents={documents} folders={folders} loading={loading} />
    </div>
  );
};
