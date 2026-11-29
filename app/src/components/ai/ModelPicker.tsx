import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "../../api";

// Model of a conversation: the workspace's default, or any OpenRouter text model with tools.

interface ModelOption {
  id: string;
  name: string;
  /** USD per million tokens. */
  pricing: { prompt: number; completion: number } | null;
}

let modelsRequest: Promise<ModelOption[]> | null = null;
const loadModels = () => {
  modelsRequest ??= apiFetch("/api/ai/text-models").then((res) => (res.ok ? res.json() : [])).catch(() => {
    modelsRequest = null;
    return [];
  });
  return modelsRequest;
};

const price = (pricing: ModelOption["pricing"]) =>
  pricing ? `${pricing.prompt.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} $ / ${pricing.completion.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} $ par M tokens` : "prix non publié";

interface ModelPickerProps {
  /** The conversation's model, or null for the workspace default. */
  value: string | null;
  defaultModel: string | null;
  disabled?: boolean;
  onChange: (model: string | null) => void;
}

export const ModelPicker = ({ value, defaultModel, disabled, onChange }: ModelPickerProps) => {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<ModelOption[] | null>(null);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    void loadModels().then(setModels);
    const close = (event: MouseEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (models ?? []).filter((model) => !q || model.id.toLowerCase().includes(q) || model.name.toLowerCase().includes(q)).slice(0, 80);
  }, [models, query]);

  const current = value ?? defaultModel;
  const choose = (model: string | null) => {
    onChange(model);
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={root} className="relative min-w-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((shown) => !shown)}
        aria-expanded={open}
        title={`Modèle : ${current ?? "aucun"}${value ? "" : " (par défaut)"}`}
        className="flex max-w-[220px] cursor-pointer items-center gap-1 truncate rounded-md bg-chip px-1.5 py-0.5 font-mono text-[11px] text-muted transition hover:bg-line-strong hover:text-ink disabled:cursor-default"
      >
        <span className="truncate">{current?.split("/").pop() ?? "modèle"}</span>
        <svg aria-hidden="true" className="h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div role="dialog" aria-label="Choisir le modèle" className="absolute bottom-full left-0 z-40 mb-1.5 flex max-h-[50vh] w-[min(360px,80vw)] flex-col rounded-[14px] bg-paper p-2 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Rechercher un modèle…"
            aria-label="Rechercher un modèle"
            className="mb-1.5 h-8 rounded-lg border border-line bg-paper px-2 text-[13px] outline-none focus:border-indigo"
          />
          <ul className="flex min-h-0 flex-col overflow-y-auto">
            <li>
              <button type="button" onClick={() => choose(null)} className={`flex w-full cursor-pointer flex-col rounded-lg px-2 py-1.5 text-left hover:bg-paper-soft ${value === null ? "bg-indigo-tint" : ""}`}>
                <span className="text-[13px] font-medium text-ink">Modèle par défaut</span>
                <span className="font-mono text-[11px] text-muted">{defaultModel ?? "non configuré"}</span>
              </button>
            </li>
            {models === null && <li className="px-2 py-3 text-[13px] text-muted">Chargement des modèles…</li>}
            {filtered.map((model) => (
              <li key={model.id}>
                <button type="button" onClick={() => choose(model.id)} className={`flex w-full cursor-pointer flex-col rounded-lg px-2 py-1.5 text-left hover:bg-paper-soft ${value === model.id ? "bg-indigo-tint" : ""}`}>
                  <span className="truncate text-[13px] text-ink">{model.name}</span>
                  <span className="truncate font-mono text-[10.5px] text-muted">{model.id} · {price(model.pricing)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
