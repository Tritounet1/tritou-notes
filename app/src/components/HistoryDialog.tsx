import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../api";
import { diffBlocks, diffWords, readableVersion, restoreBlock, type BlockChange } from "../utils/textDiff";
import { Dialog } from "./Dialog";

// A page's versions: what each one changed (blocks, words in colour), or how it differs from
// the page now, with a block (or the whole version) to put back. Versions can be named; named
// ones are kept for good.

interface Version {
  id: number;
  title: string;
  text: string;
  public: boolean;
  created_at: string;
  name: string | null;
  authorName: string | null;
}

interface HistoryDialogProps {
  documentId: number;
  type: "TEXT" | "EXCEL" | "TODO" | "DATABASE";
  current: { title: string; text: string };
  canModify: boolean;
  onClose: () => void;
  /** The page was changed from here (version or block restored): reload it. */
  onRestored: () => void;
}

const closeIcon = <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M6 6l12 12M18 6 6 18" /></svg>;

const formatDate = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const Words = ({ before, after }: { before: string; after: string }) => (
  <p className="whitespace-pre-wrap">
    {diffWords(before, after).map((part, index) =>
      part.type === "same" ? (
        <span key={index}>{part.text}</span>
      ) : part.type === "removed" ? (
        <del key={index} className="rounded-sm bg-danger-tint text-danger-ink decoration-danger-ink/60">{part.text}</del>
      ) : (
        <ins key={index} className="rounded-sm bg-neon-tint text-neon-ink no-underline">{part.text}</ins>
      ),
    )}
  </p>
);

/** Blocks of a comparison; runs of unchanged blocks are folded. */
const Changes = ({ changes, restorable, onRestoreBlock, busy }: { changes: BlockChange[]; restorable: boolean; onRestoreBlock: (index: number) => void; busy: boolean }) => {
  const [unfolded, setUnfolded] = useState<Set<number>>(() => new Set());
  if (!changes.some((change) => change.type !== "same")) return <p className="rounded-xl bg-paper-soft p-4 text-sm text-muted">Aucune différence de contenu.</p>;
  const rows: React.ReactNode[] = [];
  for (let index = 0; index < changes.length; index++) {
    const change = changes[index];
    if (change.type === "same") {
      // Unchanged blocks: the ones touching a change stay visible, longer runs fold.
      let end = index;
      while (end + 1 < changes.length && changes[end + 1].type === "same") end++;
      const run = end - index + 1;
      if (run > 2 && !unfolded.has(index)) {
        const start = index;
        rows.push(
          <button key={`fold-${index}`} type="button" onClick={() => setUnfolded((set) => new Set(set).add(start))} className="cursor-pointer self-start rounded-lg px-2 py-1 text-xs text-muted hover:bg-chip hover:text-ink">
            … {run} blocs inchangés (afficher)
          </button>,
        );
        index = end;
        continue;
      }
      rows.push(<p key={index} className="whitespace-pre-wrap text-muted">{change.text}</p>);
      continue;
    }
    const restore = restorable && (change.type === "removed" || change.type === "changed") && (
      <button type="button" disabled={busy} onClick={() => onRestoreBlock(index)} className="shrink-0 cursor-pointer self-start rounded-lg border border-line-strong bg-paper px-2 py-1 text-xs font-medium text-ink-2 hover:bg-paper-soft hover:text-ink disabled:opacity-50">
        {change.type === "removed" ? "Remettre ce bloc" : "Remettre l’ancienne forme"}
      </button>
    );
    rows.push(
      <div key={index} className={`flex gap-3 rounded-xl border-l-[3px] px-3 py-2 ${change.type === "added" ? "border-neon-dot bg-neon-tint/50" : change.type === "removed" ? "border-danger bg-danger-tint/50" : "border-indigo bg-indigo-tint/40"}`}>
        <div className="min-w-0 flex-1">
          {change.type === "changed" ? (
            <Words before={change.before} after={change.after} />
          ) : (
            <p className={`whitespace-pre-wrap ${change.type === "removed" ? "text-danger-ink line-through decoration-danger-ink/50" : "text-neon-ink"}`}>{change.text}</p>
          )}
        </div>
        {restore}
      </div>,
    );
  }
  return <div className="flex flex-col gap-2 text-sm leading-relaxed">{rows}</div>;
};

export const HistoryDialog = ({ documentId, type, current, canModify, onClose, onRestored }: HistoryDialogProps) => {
  const [versions, setVersions] = useState<Version[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<"changes" | "current">("changes");
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState<{ id: number | "current"; value: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch(`/api/document-histories/${documentId}`);
      if (!res.ok) throw new Error();
      const data: Version[] = await res.json();
      setVersions(data);
      setSelected((previous) => (previous !== null && data.some((version) => version.id === previous) ? previous : (data[data.length - 1]?.id ?? null)));
    } catch {
      setError("Impossible de charger l’historique.");
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const index = versions.findIndex((version) => version.id === selected);
  const version = index >= 0 ? versions[index] : null;
  const previous = index > 0 ? versions[index - 1] : null;
  const readable = (text: string) => readableVersion(type, text);
  // "changes": what this version changed compared with the one before; "current": this version → now.
  const changes = version ? (mode === "changes" ? diffBlocks(readable(previous?.text ?? ""), readable(version.text)) : diffBlocks(readable(version.text), readable(current.text))) : [];
  const titleBefore = mode === "changes" ? (previous?.title ?? null) : version?.title;
  const titleAfter = mode === "changes" ? version?.title : current.title;

  const run = async (request: () => Promise<Response>, failure: string) => {
    setBusy(true);
    setError("");
    const res = await request().catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError((await res?.json().catch(() => null))?.message ?? failure);
      return false;
    }
    return true;
  };

  const restoreWhole = async () => {
    if (!version) return;
    if (await run(() => apiFetch(`/api/document-histories/version/${version.id}/restore`, { method: "POST" }), "La restauration a échoué.")) {
      onRestored();
      onClose();
    }
  };

  const restoreOne = async (changeIndex: number) => {
    if (!version) return;
    const text = restoreBlock(version.text, current.text, changeIndex);
    if (await run(() => apiFetch(`/api/documents/${documentId}`, { method: "PUT", body: JSON.stringify({ text }) }), "Le bloc n’a pas pu être remis.")) {
      onRestored();
      onClose();
    }
  };

  const saveName = async () => {
    if (!naming) return;
    const ok =
      naming.id === "current"
        ? await run(() => apiFetch(`/api/document-histories/${documentId}/named`, { method: "POST", body: JSON.stringify({ name: naming.value }) }), "La version n’a pas pu être enregistrée.")
        : await run(() => apiFetch(`/api/document-histories/version/${naming.id}`, { method: "PUT", body: JSON.stringify({ name: naming.value }) }), "Le nom n’a pas pu être enregistré.");
    if (ok) {
      setNaming(null);
      void load();
    }
  };

  const nameForm = (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void saveName();
      }}
      className="flex items-center gap-1.5"
    >
      <input
        autoFocus
        value={naming?.value ?? ""}
        onChange={(event) => setNaming((current_) => (current_ ? { ...current_, value: event.target.value } : current_))}
        onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), setNaming(null))}
        placeholder="Nom de la version"
        aria-label="Nom de la version"
        maxLength={120}
        className="input min-h-8 w-56 text-xs"
      />
      <button type="submit" disabled={busy} className="btn-secondary min-h-8 px-2.5 text-xs">OK</button>
    </form>
  );

  return (
    <Dialog onClose={onClose} className="modal flex max-h-[88vh] max-w-5xl flex-col overflow-hidden" labelledBy="history-modal-title">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-6 py-4">
        <h2 id="history-modal-title" className="section-title">Historique</h2>
        <div className="flex items-center gap-2">
          {canModify &&
            (naming?.id === "current" ? (
              nameForm
            ) : (
              <button type="button" onClick={() => setNaming({ id: "current", value: "" })} className="btn-secondary min-h-9 text-xs" title="Garder l’état actuel de la page sous un nom (jamais effacé)">
                Nommer l’état actuel
              </button>
            ))}
          <button type="button" onClick={onClose} aria-label="Fermer" className="icon-btn">{closeIcon}</button>
        </div>
      </div>

      {error && <p role="alert" className="mx-6 mt-3 rounded-xl bg-danger-tint px-3 py-2 text-sm text-danger-ink">{error}</p>}

      {loading ? (
        <p className="p-8 text-center text-muted">Chargement…</p>
      ) : versions.length === 0 ? (
        <p className="p-8 text-center text-muted">Aucune version pour l’instant : elles apparaissent après les premières modifications.</p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:flex-row">
          <ul className="max-h-48 shrink-0 overflow-y-auto border-b border-line-soft bg-paper-warm p-2 sm:max-h-none sm:w-72 sm:border-r sm:border-b-0">
            {[...versions].reverse().map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => setSelected(entry.id)}
                  aria-pressed={selected === entry.id}
                  className={`w-full cursor-pointer rounded-[10px] px-3 py-2.5 text-left transition ${selected === entry.id ? "bg-indigo-tint" : "hover:bg-chip"}`}
                >
                  {entry.name && <span className="pill mb-1 bg-coral-tint text-coral-ink">🏷 {entry.name}</span>}
                  <span className="block truncate text-sm font-medium text-ink">{formatDate(entry.created_at)}</span>
                  <span className="block truncate text-xs text-muted">
                    {entry.authorName ?? "Auteur inconnu"} · {entry.title || "Sans titre"}
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {version && (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="segmented" role="tablist" aria-label="Comparaison">
                  {([["changes", "Ce que cette version a changé"], ["current", "Comparer avec la page actuelle"]] as const).map(([value, label]) => (
                    <button key={value} type="button" role="tab" aria-selected={mode === value} onClick={() => setMode(value)} className={`cursor-pointer rounded-[9px] px-3 py-1.5 font-medium transition ${mode === value ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {canModify && (
                  <div className="flex flex-wrap items-center gap-2">
                    {naming?.id === version.id ? (
                      nameForm
                    ) : (
                      <button type="button" onClick={() => setNaming({ id: version.id, value: version.name ?? "" })} className="cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-chip hover:text-ink">
                        {version.name ? "Renommer" : "Nommer cette version"}
                      </button>
                    )}
                    <button type="button" disabled={busy} onClick={restoreWhole} className="btn-secondary min-h-9 text-xs">Restaurer cette version</button>
                  </div>
                )}
              </div>

              {mode === "current" && (
                <p className="mb-3 text-xs text-muted">
                  En rouge, ce que la version avait et que la page n’a plus ; en vert, ce qui a été ajouté depuis.
                  {canModify && type === "TEXT" && " Un bloc peut être remis seul."}
                </p>
              )}

              {titleBefore !== titleAfter && titleBefore !== null && (
                <div className="mb-3 rounded-xl bg-paper-soft p-3 text-sm">
                  <p className="eyebrow mb-1">Titre</p>
                  <Words before={titleBefore ?? ""} after={titleAfter ?? ""} />
                </div>
              )}

              <Changes key={`${version.id}-${mode}`} changes={changes} restorable={canModify && mode === "current" && type === "TEXT"} onRestoreBlock={restoreOne} busy={busy} />
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
};
