import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../api";
import type { DisplayLayout, SchedulerDisplay, SchedulerPreview } from "../types/schedulerDisplay";
import { displayFromTemplate, guessDisplay, itemsOf } from "../utils/schedulerDisplay";
import { SchedulerDisplayRenderer } from "./SchedulerDisplayRenderer";

// Edits how a scheduler's results look in pages: the JSON display (also writable by the
// assistant), with a live preview on the scheduler's current results.

const LAYOUTS: { value: DisplayLayout; label: string }[] = [
  { value: "cards", label: "Cartes" },
  { value: "gallery", label: "Galerie" },
  { value: "list", label: "Liste" },
  { value: "table", label: "Tableau" },
  { value: "chart", label: "Courbe" },
];

const LAYOUT_VALUES = new Set<string>(LAYOUTS.map((layout) => layout.value));

const DISPLAY_KEYS = ["layout", "chart", "columns", "items", "group_by_url", "sort", "limit", "blocks"];
const BLOCK_KEYS = ["type", "field", "template", "label", "link", "tone", "currency", "lines", "aspect"];

/** Copy with its keys in a readable order (PostgreSQL stores JSON keys in its own order). */
const ordered = <T extends object>(value: T, keys: string[]): T =>
  Object.fromEntries([...keys.filter((key) => key in value), ...Object.keys(value).filter((key) => !keys.includes(key))].map((key) => [key, value[key as keyof T]])) as T;

const format = (display: SchedulerDisplay | null) =>
  display ? JSON.stringify(ordered({ ...display, blocks: (display.blocks ?? []).map((block) => ordered(block, BLOCK_KEYS)) }, DISPLAY_KEYS), null, 2) : "";

/** The draft as a display, or an error message (the API does the full validation). */
const parseDraft = (draft: string): { display: SchedulerDisplay | null; error: string } => {
  if (!draft.trim()) return { display: null, error: "" };
  try {
    const value = JSON.parse(draft);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return { display: null, error: "Un objet { layout, blocks } est attendu." };
    if (value.layout === "chart") {
      if (typeof value.chart?.field !== "string" || !value.chart.field) return { display: null, error: "« chart » doit indiquer le champ à tracer : { \"field\": \"price\" }." };
      return { display: { blocks: [], ...value }, error: "" };
    }
    if (!Array.isArray(value.blocks) || value.blocks.length === 0) return { display: null, error: "« blocks » doit lister au moins un bloc." };
    if (value.layout !== undefined && !LAYOUT_VALUES.has(value.layout)) return { display: null, error: "« layout » doit valoir cards, gallery, list, table ou chart." };
    return { display: { layout: "cards", ...value }, error: "" };
  } catch (error) {
    return { display: null, error: `JSON invalide : ${(error as Error).message}` };
  }
};

interface SchedulerDisplayEditorProps {
  schedulerId: number;
}

export const SchedulerDisplayEditor = ({ schedulerId }: SchedulerDisplayEditorProps) => {
  const [preview, setPreview] = useState<SchedulerPreview | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch(`/api/scraping-schedulers/${schedulerId}/preview`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SchedulerPreview | null) => {
        if (cancelled || !data) return;
        setPreview(data);
        setDraft(format(data.display));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [schedulerId]);

  const sources = useMemo(() => (preview?.sources ?? []).filter((source) => source.result !== null && source.result !== undefined), [preview]);
  const fallback = useMemo(
    () =>
      displayFromTemplate(sources.find((source) => source.scraper?.display_template?.length)?.scraper?.display_template) ??
      guessDisplay(sources.flatMap((source) => itemsOf(source.result, source.url)).slice(0, 50)),
    [sources],
  );
  const parsed = parseDraft(draft);
  const shown = parsed.display ?? fallback;
  const saved = format(preview?.display ?? null);

  const setLayout = (layout: DisplayLayout) => {
    // The chart needs a numeric field: the first price-like (or price) block's field.
    const field = shown.chart?.field ?? shown.blocks.find((block) => block.type === "price" || block.type === "trend")?.field ?? "price";
    setDraft(format({ ...shown, layout, ...(layout === "chart" && { chart: { field } }) }));
    setMessage(null);
  };

  const save = async (display: SchedulerDisplay | null) => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await apiFetch(`/api/scraping-schedulers/${schedulerId}`, { method: "PUT", body: JSON.stringify({ display }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? "Enregistrement impossible");
      setPreview((current) => (current ? { ...current, display: data.display ?? null } : current));
      setDraft(format(data.display ?? null));
      setMessage({ ok: true, text: display ? "Affichage enregistré." : "Affichage par défaut rétabli." });
    } catch (error) {
      setMessage({ ok: false, text: (error as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card p-4 sm:p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="section-title">Affichage dans les pages</h2>
          <p className="text-[13px] text-muted">
            Mise en forme du bloc <code className="font-mono text-ink-2">::scheduler[{schedulerId}]::</code>. Vous pouvez aussi demander à l’assistant, par exemple « affiche ce planificateur en cartes avec l’image, le titre et le prix ».
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Mise en page">
          {LAYOUTS.map((layout) => (
            <button key={layout.value} type="button" aria-pressed={shown.layout === layout.value} onClick={() => setLayout(layout.value)}>
              {layout.label}
            </button>
          ))}
        </div>
      </div>

      <label className="label">
        Configuration (JSON)
        <textarea
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setMessage(null);
          }}
          spellCheck={false}
          rows={Math.min(18, Math.max(6, draft.split("\n").length))}
          placeholder={`Vide : affichage par défaut.\n${format(fallback)}`}
          className="input min-h-32 py-2.5 font-mono text-xs leading-relaxed"
        />
      </label>
      {parsed.error && <p role="alert" className="text-sm text-danger-ink">{parsed.error}</p>}
      {message && <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-neon-ink" : "text-danger-ink"}`}>{message.text}</p>}

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={saving || Boolean(parsed.error) || draft.trim() === saved.trim()} onClick={() => save(parsed.display)}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </button>
        {preview?.display && (
          <button type="button" className="btn-secondary" disabled={saving} onClick={() => save(null)}>
            Revenir à l’affichage par défaut
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <span className="eyebrow">Aperçu</span>
        <div className="overflow-hidden rounded-2xl border border-line-strong text-[13px] leading-[1.4]">
          {sources.length > 0 ? (
            <SchedulerDisplayRenderer display={shown} sources={sources} />
          ) : (
            <p className="px-3.5 py-4 text-muted">Pas encore de résultat : lancez le planificateur pour voir l’aperçu.</p>
          )}
        </div>
      </div>
    </section>
  );
};
