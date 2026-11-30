import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../api";
import type { DatabaseData } from "../utils/database";

// A database fed by a scheduler: link it (each scraped item becomes a row, updated at each run),
// sync it now, or unlink it (the rows stay).

interface Props {
  documentId: number;
  source: DatabaseData["source"];
  readOnly: boolean;
  /** The page changed on the server: reload it. */
  onChanged: () => void;
}

export const DatabaseSource = ({ documentId, source, readOnly, onChanged }: Props) => {
  const [schedulers, setSchedulers] = useState<{ id: number; title: string }[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!picking && !source) return;
    apiFetch("/api/scraping-schedulers")
      .then((res) => (res.ok ? res.json() : []))
      .then((list: { id: number; title: string }[]) => setSchedulers(list.map(({ id, title }) => ({ id, title }))))
      .catch(() => setSchedulers([]));
  }, [picking, source]);

  const call = async (path: string, init: RequestInit) => {
    setBusy(true);
    setError("");
    const res = await apiFetch(`/api/documents/${documentId}/${path}`, init).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError((await res?.json().catch(() => null))?.message ?? "L’opération a échoué.");
    setPicking(false);
    onChanged();
  };

  if (!source) {
    if (readOnly) return null;
    return picking ? (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line-strong px-3 py-2 text-xs">
        <span className="text-ink-2">Alimenter depuis :</span>
        <select
          disabled={busy || !schedulers}
          defaultValue=""
          onChange={(event) => event.target.value && void call("source", { method: "PUT", body: JSON.stringify({ schedulerId: Number(event.target.value) }) })}
          aria-label="Planificateur qui alimente la base"
          className="input min-h-8 w-64 text-xs"
        >
          <option value="">{schedulers ? "Choisir un planificateur…" : "Chargement…"}</option>
          {schedulers?.map((scheduler) => <option key={scheduler.id} value={scheduler.id}>{scheduler.title}</option>)}
        </select>
        <button type="button" onClick={() => setPicking(false)} className="cursor-pointer px-1 text-muted hover:text-ink">Annuler</button>
        <span className="basis-full text-muted">Chaque élément scrapé deviendra une ligne, mise à jour à chaque exécution. Vos propres colonnes sont conservées.</span>
        {error && <span role="alert" className="text-danger-ink">{error}</span>}
      </div>
    ) : (
      <button type="button" onClick={() => setPicking(true)} className="cursor-pointer self-start rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-2 hover:bg-chip hover:text-ink">
        ↻ Alimenter depuis un planificateur
      </button>
    );
  }

  const title = schedulers?.find((scheduler) => scheduler.id === source.schedulerId)?.title ?? `Planificateur ${source.schedulerId}`;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-indigo-tint px-3 py-2 text-xs text-indigo-ink">
      <span>
        ↻ Alimentée par <Link to={`/scraping-scheduler/${source.schedulerId}`} className="font-semibold underline underline-offset-2">{title}</Link>
        {source.lastSync && ` · mise à jour le ${new Date(source.lastSync).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}
      </span>
      {source.error && <span className="text-danger-ink">· dernière synchronisation en échec : {source.error}</span>}
      {!readOnly && (
        <span className="ml-auto flex gap-1">
          <button type="button" disabled={busy} onClick={() => void call("sync", { method: "POST" })} className="cursor-pointer rounded-lg px-2 py-1 font-medium hover:bg-indigo-soft disabled:opacity-60">{busy ? "…" : "Synchroniser"}</button>
          <button type="button" disabled={busy} onClick={() => void call("source", { method: "PUT", body: JSON.stringify({ schedulerId: null }) })} className="cursor-pointer rounded-lg px-2 py-1 hover:bg-indigo-soft disabled:opacity-60">Délier</button>
        </span>
      )}
      {error && <span role="alert" className="basis-full text-danger-ink">{error}</span>}
    </div>
  );
};
