import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "./api";
import { useConfirm } from "./hooks/useConfirm";
import { docTypeStyles } from "./utils/docTypes";
import { notifyDocumentsChanged } from "./utils/documentEvents";

// Pages deleted less than 30 days ago: restore them, or delete them for good.

interface TrashEntry {
  id: number;
  title: string;
  type: keyof typeof docTypeStyles;
  deleted_at: string;
  subPages: number;
  purge_at: string;
}

const DAY = 24 * 60 * 60 * 1000;

const remaining = (iso: string) => {
  const days = Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / DAY));
  return days <= 1 ? "supprimée demain" : `encore ${days} jours`;
};

export const TrashPage = () => {
  const [confirm, confirmDialog] = useConfirm();
  const [entries, setEntries] = useState<TrashEntry[] | null>(null);
  const [error, setError] = useState("");
  const [restored, setRestored] = useState<{ id: number; title: string; movedToRoot: boolean } | null>(null);
  const [busy, setBusy] = useState<number | "all" | null>(null);

  const load = () =>
    apiFetch("/api/trash")
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "Corbeille indisponible");
        setEntries(await res.json());
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Corbeille indisponible"));

  useEffect(() => {
    void load();
  }, []);

  const restore = async (entry: TrashEntry) => {
    setBusy(entry.id);
    setError("");
    const res = await apiFetch(`/api/trash/${entry.id}/restore`, { method: "POST" });
    setBusy(null);
    if (!res.ok) return setError("La restauration a échoué.");
    const data = await res.json();
    setRestored({ id: entry.id, title: entry.title, movedToRoot: data.movedToRoot });
    setEntries((list) => list?.filter((item) => item.id !== entry.id) ?? null);
    notifyDocumentsChanged();
  };

  const purge = async (entry: TrashEntry) => {
    const ok = await confirm({
      title: "Supprimer définitivement ?",
      message: `« ${entry.title || "Sans titre"} »${entry.subPages ? ` et ses ${entry.subPages} sous-page${entry.subPages > 1 ? "s" : ""}` : ""} seront supprimés avec leur historique et leurs images. Cette action est définitive.`,
    });
    if (!ok) return;
    setBusy(entry.id);
    const res = await apiFetch(`/api/trash/${entry.id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return setError("La suppression a échoué.");
    setEntries((list) => list?.filter((item) => item.id !== entry.id) ?? null);
  };

  const emptyAll = async () => {
    const ok = await confirm({ title: "Vider la corbeille ?", message: `${entries?.length ?? 0} page${(entries?.length ?? 0) > 1 ? "s" : ""} et leurs sous-pages seront supprimées définitivement.` });
    if (!ok) return;
    setBusy("all");
    const res = await apiFetch("/api/trash", { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return setError("La corbeille n’a pas pu être vidée.");
    setEntries([]);
  };

  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-7 px-5 pt-6 pb-16 sm:px-10 sm:pt-10">
      {confirmDialog}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="page-title">Corbeille</h1>
          <p className="text-[15px] text-ink-2">Les pages supprimées y restent 30 jours, avec leurs sous-pages, puis sont effacées définitivement.</p>
        </div>
        {entries && entries.length > 0 && (
          <button type="button" onClick={emptyAll} disabled={busy !== null} className="btn-danger">
            Vider la corbeille
          </button>
        )}
      </header>

      {error && <p role="alert" className="rounded-[12px] bg-danger-tint px-4 py-3 text-sm text-danger-ink">{error}</p>}
      {restored && (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-[12px] bg-neon-tint px-4 py-3 text-sm text-neon-ink">
          « {restored.title || "Sans titre"} » est restaurée{restored.movedToRoot ? " à la racine (sa page parente n’existe plus)" : ""}.
          <Link to={`/document/${restored.id}`} className="font-semibold underline underline-offset-2">Ouvrir</Link>
        </p>
      )}

      {entries === null && !error ? (
        <p className="py-12 text-center text-muted">Chargement…</p>
      ) : entries && entries.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line-strong py-14 text-center">
          <p className="font-display text-lg font-semibold text-ink">La corbeille est vide</p>
          <p className="text-sm text-muted">Les pages que vous supprimez arrivent ici.</p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-line-soft rounded-2xl border border-line">
          {entries?.map((entry) => {
            const style = docTypeStyles[entry.type] ?? docTypeStyles.TEXT;
            return (
              <li key={entry.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className={`pill shrink-0 ${style.chip}`}>{style.label}</span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium text-ink">{entry.title || "Sans titre"}</span>
                  <span className="text-xs text-muted">
                    Supprimée le {new Date(entry.deleted_at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
                    {entry.subPages > 0 && ` · ${entry.subPages} sous-page${entry.subPages > 1 ? "s" : ""}`}
                    {" · "}
                    {remaining(entry.purge_at)}
                  </span>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" onClick={() => restore(entry)} disabled={busy !== null} className="btn-secondary min-h-9">
                    Restaurer
                  </button>
                  <button type="button" onClick={() => purge(entry)} disabled={busy !== null} aria-label={`Supprimer définitivement « ${entry.title || "Sans titre"} »`} className="btn-danger min-h-9">
                    Supprimer
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
