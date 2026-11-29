import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { Dialog } from "../components/Dialog";

// Dialogs opened from the "/" menu of text pages.

const closeIcon = (
  <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);

interface SchedulerSummary {
  id: number;
  title: string;
  status: string;
}

export const SchedulerPickerDialog = ({ onPick, onClose }: { onPick: (id: number) => void; onClose: () => void }) => {
  const [schedulers, setSchedulers] = useState<SchedulerSummary[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch("/api/scraping-schedulers")
      .then((res) => {
        if (!res.ok) throw new Error(`schedulers ${res.status}`);
        return res.json();
      })
      .then((list: SchedulerSummary[]) => active && setSchedulers(list))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  return (
    <Dialog onClose={onClose} className="modal max-w-md p-6" labelledBy="scheduler-modal-title">
      <div className="mb-4 flex items-center justify-between">
        <h2 id="scheduler-modal-title" className="section-title">Lier un planificateur</h2>
        <button type="button" onClick={onClose} aria-label="Fermer" className="icon-btn">{closeIcon}</button>
      </div>
      {failed ? (
        <p role="alert" className="py-6 text-center text-sm text-danger-ink">Impossible de charger les planificateurs (accès aux pages Scrapers requis ?).</p>
      ) : schedulers === null ? (
        <p className="py-6 text-center text-sm text-muted">Chargement…</p>
      ) : schedulers.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">Aucun planificateur disponible.</p>
      ) : (
        <div className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {schedulers.map((scheduler) => (
            <button
              key={scheduler.id}
              type="button"
              onClick={() => onPick(scheduler.id)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-line px-4 py-3 text-left transition hover:border-indigo-soft hover:bg-indigo-tint"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink">{scheduler.title}</span>
                <span className="mt-0.5 block font-mono text-xs text-muted">#{scheduler.id}</span>
              </span>
              <span className={`pill shrink-0 ${scheduler.status === "ACTIVATE" ? "bg-neon-tint text-neon-ink" : scheduler.status === "RUNNING" ? "bg-indigo-tint text-indigo-ink" : "bg-chip text-ink-2"}`}>
                {scheduler.status === "ACTIVATE" ? "Actif" : scheduler.status === "RUNNING" ? "En cours" : "Inactif"}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="mt-5 flex justify-end">
        <button type="button" onClick={onClose} className="btn-secondary">Annuler</button>
      </div>
    </Dialog>
  );
};

export const ScrapeDialog = ({ onScrape, onClose }: { onScrape: (url: string) => void; onClose: () => void }) => {
  const [url, setUrl] = useState("");
  const submit = () => {
    if (url.trim()) onScrape(url.trim());
  };
  return (
    <Dialog onClose={onClose} className="modal max-w-md p-6" labelledBy="scrape-modal-title">
      <div className="mb-4 flex items-center justify-between">
        <h2 id="scrape-modal-title" className="section-title">Scraper une URL</h2>
        <button type="button" onClick={onClose} aria-label="Fermer" className="icon-btn">{closeIcon}</button>
      </div>
      <label className="label mb-4">
        URL
        <input
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            }
          }}
          placeholder="https://example.com/page"
          className="input font-mono"
          autoFocus
        />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Annuler</button>
        <button type="button" onClick={submit} disabled={!url.trim()} className="btn-primary">Scraper</button>
      </div>
    </Dialog>
  );
};
