import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import type { SchedulerPreview } from "../types/schedulerDisplay";
import { SCHEDULERS_CHANGED } from "../utils/documentEvents";
import { displayFromTemplate, guessDisplay, itemsOf } from "../utils/schedulerDisplay";
import { SchedulerDisplayRenderer } from "./SchedulerDisplayRenderer";

interface SchedulerBlockProps {
  schedulerId: number;
  /** The page showing the block: its data then comes through the page (public pages too). */
  documentId?: number;
  onDelete?: () => void;
}

export const SchedulerBlock = ({ schedulerId, documentId, onDelete }: SchedulerBlockProps) => {
  const [preview, setPreview] = useState<SchedulerPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await apiFetch(documentId ? `/api/documents/${documentId}/schedulers/${schedulerId}` : `/api/scraping-schedulers/${schedulerId}/preview`);
        if (!res.ok) throw new Error("Scheduler introuvable");
        const data: SchedulerPreview = await res.json();
        if (!cancelled) {
          setPreview(data);
          setError("");
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Erreur");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    // Reload (without the loading state) when the assistant changed a scheduler.
    window.addEventListener(SCHEDULERS_CHANGED, load);
    return () => {
      cancelled = true;
      window.removeEventListener(SCHEDULERS_CHANGED, load);
    };
  }, [schedulerId, documentId]);

  const sources = preview?.sources ?? [];
  const withResult = sources.filter((source) => source.result !== null && source.result !== undefined);
  const failing = sources.filter((source) => source.error);
  // The scheduler's own display, else its scraper's template, else a guess from the data.
  const display =
    preview?.display ??
    displayFromTemplate(withResult.find((source) => source.scraper?.display_template?.length)?.scraper?.display_template) ??
    guessDisplay(withResult.flatMap((source) => itemsOf(source.result, source.url)).slice(0, 50));

  return (
    <section aria-label="Bloc planificateur" className="my-4 overflow-hidden rounded-2xl border border-line-strong leading-[1.4]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-ink px-3.5 py-3 text-white">
        <span className="flex min-w-0 items-center gap-2.5 text-sm font-semibold">
          <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${error ? "bg-danger" : "bg-neon shadow-[0_0_0_4px_rgba(212,244,90,0.25)]"}`} />
          <span className="truncate">
            Planificateur · {loading ? "Chargement…" : error ? "introuvable" : preview?.title}
            {!loading && !error && sources.length > 1 && <span className="ml-1.5 font-normal text-stone">· {sources.length} URL</span>}
          </span>
        </span>
        <span className="flex items-center gap-2">
          {preview?.last_run_at && (
            <span className="font-mono text-[11px] text-stone">
              live · {new Date(preview.last_run_at).toLocaleString("fr-FR")}
            </span>
          )}
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              aria-label="Supprimer ce bloc planificateur"
              title="Supprimer ce bloc planificateur"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-stone transition hover:bg-white/10 hover:text-white"
            >
              <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          )}
        </span>
      </div>

      {/* Body */}
      <div className="text-[13px]">
        {loading && (
          <p className="animate-pulse px-3.5 py-4 text-muted">Chargement des données…</p>
        )}
        {!loading && error && (
          <p className="px-3.5 py-4 text-danger-ink">{error}</p>
        )}
        {!loading && !error && withResult.length === 0 && (
          <p className="px-3.5 py-4 text-muted">
            {sources.length === 0
              ? "Ce planificateur ne suit encore aucune URL."
              : "Aucune donnée disponible — le planificateur n’a pas encore été exécuté."}
          </p>
        )}
        {!loading && !error && withResult.length > 0 && <SchedulerDisplayRenderer display={display} sources={withResult} />}
        {!loading && !error && failing.length > 0 && (
          <p
            className="border-t border-line-soft bg-danger-tint/50 px-3.5 py-2 text-xs text-danger-ink"
            title={failing.map((source) => `${source.url} : ${source.error}`).join("\n")}
          >
            {failing.length} URL en erreur au dernier passage{withResult.length > 0 ? " — derniers résultats valides affichés" : ""}.
          </p>
        )}
      </div>
    </section>
  );
};
