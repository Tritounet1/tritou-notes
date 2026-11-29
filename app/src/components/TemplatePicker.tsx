import { useEffect, useState } from "react";
import { apiFetch } from "../api";

// "Partir d'un modèle": shown on an empty text page or to-do list.

interface Template {
  id: string;
  label: string;
  description: string;
  icon: string;
  type: "TEXT" | "TODO";
}

let cache: Promise<Template[]> | null = null;
const loadTemplates = () =>
  (cache ??= apiFetch("/api/documents/templates")
    .then((res) => (res.ok ? res.json() : []))
    .catch(() => {
      cache = null;
      return [];
    }));

export const TemplatePicker = ({ documentId, type, onApplied }: { documentId: number; type: "TEXT" | "TODO"; onApplied: () => void }) => {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    void loadTemplates().then((list: Template[]) => alive && setTemplates(list.filter((template) => template.type === type)));
    return () => {
      alive = false;
    };
  }, [type]);
  if (!templates.length) return null;

  const apply = async (template: Template) => {
    setBusy(template.id);
    setError("");
    const res = await apiFetch(`/api/documents/${documentId}/template`, { method: "POST", body: JSON.stringify({ template: template.id }) }).catch(() => null);
    setBusy(null);
    if (res?.ok) onApplied();
    else setError((await res?.json().catch(() => null))?.message ?? "Le modèle n’a pas pu être appliqué.");
  };

  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-dashed border-line-strong p-3.5">
      <span className="eyebrow">Partir d’un modèle</span>
      <div className="flex flex-wrap gap-2">
        {templates.map((template) => (
          <button
            key={template.id}
            type="button"
            disabled={busy !== null}
            onClick={() => apply(template)}
            title={template.description}
            className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-paper px-3 py-2 text-left text-[13px] transition hover:border-line-strong hover:bg-paper-soft disabled:opacity-60"
          >
            <span aria-hidden="true" className="text-base leading-none">{template.icon}</span>
            <span className="flex flex-col">
              <span className="font-medium text-ink">{busy === template.id ? "Application…" : template.label}</span>
              <span className="text-[11.5px] text-muted">{template.description}</span>
            </span>
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-xs text-danger-ink">{error}</p>}
    </div>
  );
};
