import { useEffect, useState } from "react";
import { apiFetch } from "../api";

// Administrators: semantic search (embedding model, how much of the workspace is indexed).

interface Status {
  enabled: boolean;
  model: string | null;
  pages: number;
  indexed: number;
  chunks: number;
  models: { id: string; name: string }[];
}

export const SemanticSettings = ({ settingsId, onFeedback }: { settingsId: number; onFeedback: (type: "success" | "error", message: string) => void }) => {
  const [status, setStatus] = useState<Status | null>(null);
  const [model, setModel] = useState("");
  const load = () =>
    apiFetch("/api/ai/semantic")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Status | null) => {
        setStatus(data);
        if (data) setModel(data.model ?? "");
      })
      .catch(() => setStatus(null));
  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    const res = await apiFetch(`/api/settings/${settingsId}`, { method: "PUT", body: JSON.stringify({ aiEmbeddingModel: model || null }) }).catch(() => null);
    if (!res?.ok) return onFeedback("error", "Le modèle n’a pas pu être enregistré");
    if (model) await apiFetch("/api/ai/semantic/reindex", { method: "POST" }).catch(() => null);
    onFeedback("success", model ? "Modèle enregistré : l’indexation des pages a commencé" : "Recherche sémantique désactivée");
    void load();
  };

  if (!status) return null;
  const share = status.pages ? Math.round((status.indexed / status.pages) * 100) : 0;
  return (
    <section className="flex flex-col gap-4 border-t border-line-soft pt-6">
      <div className="flex flex-col gap-1">
        <h3 className="font-display text-lg font-bold text-ink">Recherche par le sens</h3>
        <p className="text-sm text-muted">Les pages sont découpées en passages, chacun converti en vecteur (embedding). L’assistant (outil <code className="font-mono text-xs">semantic_search</code>) et la palette ⌘K retrouvent alors une page par le sens d’une question, même sans ses mots exacts. Le coût est faible : quelques centimes pour indexer des centaines de pages.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="label min-w-64 flex-1">
          Modèle d’embeddings
          <select value={model} onChange={(event) => setModel(event.target.value)} className="input">
            <option value="">Désactivée</option>
            {status.model && !status.models.some((item) => item.id === status.model) && <option value={status.model}>{status.model}</option>}
            {status.models.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => void save()} disabled={model === (status.model ?? "")} className="btn-secondary">Enregistrer</button>
      </div>
      {status.enabled && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-mono text-xs text-ink-2">{status.indexed} / {status.pages} pages indexées ({status.chunks} passages)</span>
          <span className="h-1.5 w-40 overflow-hidden rounded-full bg-chip"><span className="block h-full rounded-full bg-neon-dot" style={{ width: `${share}%` }} /></span>
          <button
            type="button"
            onClick={async () => {
              const res = await apiFetch("/api/ai/semantic/reindex", { method: "POST" }).catch(() => null);
              onFeedback(res?.ok ? "success" : "error", res?.ok ? "Indexation lancée" : "L’indexation n’a pas pu être lancée");
            }}
            className="cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-indigo hover:bg-indigo-tint"
          >
            Indexer maintenant
          </button>
        </div>
      )}
    </section>
  );
};
