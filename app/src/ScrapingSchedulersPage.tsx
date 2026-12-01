import { useEffect, useState } from "react";
import { Dialog } from "./components/Dialog";
import { JsonTransfer } from "./components/JsonTransfer";
import { Link, useNavigate } from "react-router-dom";
import { apiFetch } from "./api";
import { useAuth } from "./hooks/useAuth";
import { describeCron, formatRun, STATUS_STYLE, type ScrapingScheduler } from "./utils/schedulers";

const Icon = ({ d, className = "w-4 h-4" }: { d: string; className?: string }) => (
  <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);

const DAY_MS = 86_400_000;

const formatDelay = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(minutes / 60);
  return h ? `${h} h ${String(minutes % 60).padStart(2, "0")} min` : `${minutes} min`;
};

/** Dark strip showing today's cron runs per scheduler, past filled, upcoming outlined. */
/** Overview of the schedulers' health: active, failing, failing URLs, next run. */
const HealthSummary = ({ schedulers }: { schedulers: ScrapingScheduler[] }) => {
  const active = schedulers.filter((s) => s.status !== "DESACTIVATE");
  const failing = schedulers.filter((s) => (s.health?.failing ?? 0) > 0 || s.status === "ERROR");
  const failingUrls = schedulers.reduce((sum, s) => sum + (s.health?.failing ?? 0), 0);
  const urls = schedulers.reduce((sum, s) => sum + (s.health?.urls ?? 0), 0);
  const next = active.map((s) => s.next_run_at).filter(Boolean).sort()[0] ?? null;
  const tiles = [
    { label: "Actifs", value: `${active.length} / ${schedulers.length}` },
    { label: "En erreur", value: String(failing.length), alert: failing.length > 0 },
    { label: "URL en échec", value: `${failingUrls} / ${urls}`, alert: failingUrls > 0 },
    { label: "Prochain passage", value: next ? formatRun(next) : "—" },
  ];
  return (
    <section aria-label="Santé des planificateurs" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {tiles.map((tile) => (
        <div key={tile.label} className="card flex flex-col gap-1 px-4 py-3">
          <span className="eyebrow">{tile.label}</span>
          <span className="flex items-center gap-1.5 font-display text-[22px] font-bold text-ink">
            {tile.alert && (
              <svg aria-label="Attention" role="img" className="h-4 w-4 shrink-0 text-danger" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
            )}
            {tile.value}
          </span>
        </div>
      ))}
    </section>
  );
};

/** Health line of a scheduler card: failing URLs (with the last error) or success rate. */
const HealthLine = ({ scheduler }: { scheduler: ScrapingScheduler }) => {
  const health = scheduler.health;
  if (!health || health.urls === 0) return <span className="text-xs text-muted">Aucune URL suivie</span>;
  if (health.failing === 0) {
    return (
      <span className="flex items-center gap-1 text-xs text-ink-2">
        <svg aria-hidden="true" className="h-3.5 w-3.5 text-neon-dot" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5 9-10" /></svg>
        {health.urls} URL en ordre{health.successRate !== null ? ` · ${health.successRate} % de réussite récente` : ""}
      </span>
    );
  }
  const error = health.errors[0];
  return (
    <span className="flex min-w-0 flex-col gap-0.5 text-xs">
      <span className="flex items-center gap-1 font-medium text-danger-ink">
        <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
        {health.failing} URL en échec sur {health.urls}{health.streak > 1 ? ` · ${health.streak} exécutions de suite` : ""}
      </span>
      {error && <span className="truncate text-muted" title={`${error.url} : ${error.error}`}>{error.error}</span>}
    </span>
  );
};

const TodayTimeline = ({ schedulers }: { schedulers: ScrapingScheduler[] }) => {
  // Frozen at mount: the page is a snapshot, like the rest of the list.
  const [now] = useState(() => Date.now());
  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  const lanes = schedulers.filter((s) => s.cron_expression && s.timeline?.length);
  if (!lanes.length) return null;

  const upcoming = lanes
    .filter((s) => s.status !== "DESACTIVATE")
    .flatMap((s) => s.timeline.map((iso) => new Date(iso).getTime()))
    .filter((t) => t > now);
  const next = upcoming.length ? Math.min(...upcoming) : null;
  const pct = (t: number) => `${((t - dayStart) / DAY_MS) * 100}%`;

  return (
    <section aria-label="Exécutions d’aujourd’hui" className="cover-ink rounded-[18px] px-[22px] pt-5 pb-[18px] text-white flex flex-col gap-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-xl font-bold">Aujourd’hui</h2>
        {next && (
          <span className="font-mono text-xs text-stone">
            prochaine exécution dans <span className="text-neon">{formatDelay(next - now)}</span>
          </span>
        )}
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[640px] flex flex-col gap-2">
          {lanes.map((s) => {
            const off = s.status === "DESACTIVATE";
            const ticks = s.timeline
              .map((iso) => new Date(iso).getTime())
              .filter((t) => t >= dayStart && t < dayStart + DAY_MS);
            return (
              <div key={s.id} className="flex items-center gap-3">
                <Link to={`/scraping-scheduler/${s.id}`} className="w-[140px] flex-none text-[13px] text-code-ink truncate hover:text-neon">
                  {s.title}
                </Link>
                <div className="flex-1 h-[22px] relative rounded-md bg-night">
                  {ticks.map((t) => {
                    const past = t <= now;
                    const color = off
                      ? "bg-umber"
                      : past
                        ? s.status === "ERROR" ? "bg-danger" : "bg-neon-dot"
                        : s.status === "RUNNING" ? "bg-indigo" : "bg-neon";
                    return (
                      <span
                        key={t}
                        title={new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                        className={`absolute top-1 bottom-1 w-2 -ml-1 rounded-[3px] ${color} ${past ? "" : "ring-1 ring-white/50 ring-offset-1 ring-offset-night"}`}
                        style={{ left: pct(t) }}
                      />
                    );
                  })}
                  <span className="absolute -top-1 -bottom-1 w-0.5 rounded-sm bg-white" style={{ left: pct(now) }} aria-hidden="true" />
                </div>
              </div>
            );
          })}
          <div className="flex gap-3 font-mono text-[10px] text-code-faint" aria-hidden="true">
            <span className="w-[140px] flex-none" />
            <div className="flex-1 flex justify-between">
              <span>00</span><span>06</span><span>12</span><span>18</span><span>24</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export const ScrapingSchedulersPage = () => {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const [schedulers, setSchedulers] = useState<ScrapingScheduler[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [imported, setImported] = useState("");
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [error, setError] = useState("");
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [toggleError, setToggleError] = useState("");

  useEffect(() => {
    fetchSchedulers();
  }, []);

  const fetchSchedulers = async () => {
    try {
      const response = await apiFetch("/api/scraping-schedulers");
      if (response.ok) {
        const data = await response.json();
        setSchedulers(data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      setError("Le titre est requis");
      return;
    }

    setCreating(true);
    setError("");

    try {
      const response = await apiFetch("/api/scraping-schedulers", {
        method: "POST",
        body: JSON.stringify({
          title: newTitle,
          description: newDescription,
        }),
      });

      if (response.ok) {
        const scheduler = await response.json();
        setShowModal(false);
        setNewTitle("");
        setNewDescription("");
        navigate(`/scraping-scheduler/${scheduler.id}`);
      } else {
        setError("Erreur lors de la création");
      }
    } catch {
      setError("Erreur lors de la création");
    } finally {
      setCreating(false);
    }
  };

  /** Runs a scheduler now; the list refreshes until it is done. */
  const runNow = async (scheduler: ScrapingScheduler) => {
    const response = await apiFetch(`/api/scraping-schedulers/${scheduler.id}/run`, { method: "POST" });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setToggleError(`${scheduler.title || "Planificateur"} : ${data.message || "lancement impossible."}`);
      return;
    }
    setToggleError("");
    setSchedulers((list) => list.map((s) => (s.id === scheduler.id ? { ...s, status: "RUNNING" } : s)));
  };

  // A running scheduler is followed until it ends.
  const anyRunning = schedulers.some((s) => s.status === "RUNNING");
  useEffect(() => {
    if (!anyRunning) return;
    const timer = window.setInterval(() => void fetchSchedulers(), 3000);
    return () => window.clearInterval(timer);
  }, [anyRunning]);

  // Same endpoint as the detail page's switch; RUNNING counts as "on".
  const toggleStatus = async (scheduler: ScrapingScheduler) => {
    const status = scheduler.status === "DESACTIVATE" ? "ACTIVATE" : "DESACTIVATE";
    setTogglingId(scheduler.id);
    try {
      const response = await apiFetch(`/api/scraping-schedulers/${scheduler.id}`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      });
      if (response.ok) {
        const updated = await response.json();
        setSchedulers((list) => list.map((s) => (s.id === scheduler.id ? { ...s, ...updated } : s)));
        setToggleError("");
      } else {
        const data = await response.json().catch(() => ({}));
        setToggleError(`${scheduler.title || "Planificateur"} : ${data.message || "modification refusée."}`);
      }
    } catch {
      setToggleError("La modification a échoué (connexion ?).");
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div className="max-w-[1120px] mx-auto px-5 sm:px-10 pt-6 sm:pt-10 pb-16 flex flex-col gap-7">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div className="flex flex-col gap-2">
          <h1 className="page-title">Planificateurs</h1>
          <p className="text-[15px] text-ink-2">
            Des scrapes qui tournent tout seuls, au rythme d’une expression cron.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <JsonTransfer path="/api/scraping-schedulers" fileName="planificateurs.json" what="planificateurs" canImport={hasPermission("modifyScraperStatus")} onImported={(message) => { setImported(message); fetchSchedulers(); }} />
          {hasPermission("modifyScraperStatus") && (
            <button type="button" onClick={() => setShowModal(true)} className="btn-primary">
              <Icon d="M12 5v14M5 12h14" />
              Nouveau planificateur
            </button>
          )}
        </div>
      </header>
      {imported && <p role="status" className="rounded-[12px] bg-neon-tint px-4 py-3 text-sm text-neon-ink">{imported}</p>}
      {toggleError && <p role="alert" className="text-sm text-danger-ink">{toggleError}</p>}

      {loading ? (
        <p className="py-24 text-center text-muted">Chargement…</p>
      ) : schedulers.length === 0 ? (
        <p className="py-16 text-center text-muted border border-dashed border-line-strong rounded-2xl">
          Aucun planificateur. Créez votre premier planificateur !
        </p>
      ) : (
        <>
        <HealthSummary schedulers={schedulers} />
        <TodayTimeline schedulers={schedulers} />
        <div className="flex flex-col gap-2.5">
          {schedulers.map((scheduler) => {
            const st = STATUS_STYLE[scheduler.status] ?? STATUS_STYLE.DESACTIVATE;
            const human = scheduler.cron_expression && describeCron(scheduler.cron_expression);
            return (
              <div
                key={scheduler.id}
                className="card relative flex flex-wrap items-center gap-[18px] px-[18px] py-4 hover:border-line-strong hover:bg-paper-warm transition"
              >
                <span className={`w-11 h-11 flex-none rounded-xl flex items-center justify-center ${st.tile}`}>
                  <Icon d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" className="w-5 h-5" />
                </span>
                <div className="flex-[999_1_220px] min-w-0 flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* The ::after overlay makes the whole card clickable while the switch stays a separate control. */}
                    <Link
                      to={`/scraping-scheduler/${scheduler.id}`}
                      className="font-semibold text-base text-ink after:absolute after:inset-0 after:rounded-2xl"
                    >
                      {scheduler.title}
                    </Link>
                    <span className={`pill ${st.pill}`}>{st.label}</span>
                  </div>
                  {scheduler.description && (
                    <span className="text-[13px] text-muted truncate">{scheduler.description}</span>
                  )}
                  <HealthLine scheduler={scheduler} />
                </div>
                <div className="flex-[1_1_180px] flex flex-col gap-1">
                  {scheduler.cron_expression ? (
                    <>
                      <code className="self-start font-mono text-xs px-2 py-[3px] rounded-[7px] bg-chip text-ink">
                        {scheduler.cron_expression}
                      </code>
                      {human && <span className="text-[13px] text-ink-2">{human}</span>}
                    </>
                  ) : (
                    <span className="text-[13px] text-muted">Pas de cron</span>
                  )}
                </div>
                <div className="flex-[1_1_150px] flex flex-col gap-0.5 text-xs text-muted">
                  <span>
                    Dernière : <span className="font-mono text-ink">{formatRun(scheduler.last_run_at)}</span>
                  </span>
                  <span>
                    Suivante : <span className="font-mono text-ink">{formatRun(scheduler.next_run_at)}</span>
                  </span>
                </div>
                {hasPermission("useScraper") && (
                  <button
                    type="button"
                    onClick={() => runNow(scheduler)}
                    disabled={scheduler.status === "RUNNING"}
                    aria-label={`Lancer ${scheduler.title} maintenant`}
                    title={scheduler.status === "RUNNING" ? "En cours d’exécution" : "Lancer maintenant"}
                    className="icon-btn relative z-10 h-9 w-9 flex-none disabled:cursor-default disabled:opacity-50"
                  >
                    {scheduler.status === "RUNNING" ? (
                      <span aria-hidden="true" className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo border-t-transparent" />
                    ) : (
                      <Icon d="M7 4v16l13-8z" className="h-4 w-4" />
                    )}
                  </button>
                )}
                {hasPermission("modifyScraperStatus") ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={scheduler.status !== "DESACTIVATE"}
                    aria-label={`Activer ${scheduler.title}`}
                    disabled={togglingId === scheduler.id}
                    onClick={() => toggleStatus(scheduler)}
                    className={`relative z-10 flex-none w-[46px] h-7 rounded-full p-[3px] flex transition cursor-pointer disabled:opacity-60 ${
                      scheduler.status !== "DESACTIVATE" ? "bg-indigo justify-end" : "bg-stone-soft justify-start"
                    }`}
                  >
                    <span className="w-[22px] h-[22px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.25)]" />
                  </button>
                ) : (
                  <Icon d="M9 6l6 6-6 6" className="w-4 h-4 text-muted flex-none" />
                )}
              </div>
            );
          })}
        </div>
        </>
      )}

      {showModal && (
        <Dialog onClose={() => setShowModal(false)} className="modal max-w-md" labelledBy="new-scheduler-title" closeOnBackdrop>
            <div className="px-6 pt-5 pb-3 flex items-center justify-between">
              <h2 id="new-scheduler-title" className="section-title">
                Nouveau planificateur
              </h2>
              <button type="button" onClick={() => setShowModal(false)} className="icon-btn" aria-label="Fermer">
                <Icon d="M6 6l12 12M18 6L6 18" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="px-6 pb-6 flex flex-col gap-4">
              {error && (
                <div className="px-3 py-2.5 rounded-[10px] bg-danger-tint text-danger-ink text-sm">{error}</div>
              )}

              <label className="label">
                Titre
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="input"
                  placeholder="Mon planificateur"
                />
              </label>

              <label className="label">
                Description
                <textarea
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  className="input py-2 resize-none"
                  rows={3}
                  placeholder="Description du planificateur…"
                />
              </label>

              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => setShowModal(false)} className="btn-secondary flex-1">
                  Annuler
                </button>
                <button type="submit" disabled={creating} className="btn-primary flex-1">
                  {creating ? "Création…" : "Créer"}
                </button>
              </div>
            </form>
        </Dialog>
      )}
    </div>
  );
};
