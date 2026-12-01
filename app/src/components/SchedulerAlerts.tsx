import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../api";
import type { SchedulerPreview } from "../types/schedulerDisplay";
import { itemsOf } from "../utils/schedulerDisplay";

// "Préviens-moi quand…": the current user's alerts on a scheduler's results.

type Operator = "BELOW" | "ABOVE" | "CHANGES" | "CONTAINS";

interface Alert {
  id: number;
  field: string;
  operator: Operator;
  value: string | null;
  email: boolean;
  active: boolean;
  label: string;
  last_triggered_at: string | null;
}

const OPERATORS: { value: Operator; label: string; needsValue: boolean; placeholder?: string }[] = [
  { value: "BELOW", label: "passe sous", needsValue: true, placeholder: "50" },
  { value: "ABOVE", label: "passe au-dessus de", needsValue: true, placeholder: "100" },
  { value: "CHANGES", label: "change", needsValue: false },
  { value: "CONTAINS", label: "contient", needsValue: true, placeholder: "promo" },
];

export const SchedulerAlerts = ({ schedulerId }: { schedulerId: number }) => {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [fields, setFields] = useState<string[]>([]);
  const [draft, setDraft] = useState({ field: "", operator: "BELOW" as Operator, value: "", email: true });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch(`/api/alerts?schedulerId=${schedulerId}`).then((res) => (res.ok ? res.json() : [])).then(setAlerts).catch(() => {});
    // Field names seen in the current results, offered as suggestions.
    apiFetch(`/api/scraping-schedulers/${schedulerId}/preview`)
      .then((res) => (res.ok ? res.json() : null))
      .then((preview: SchedulerPreview | null) => {
        if (!preview) return;
        const keys = new Set<string>();
        for (const source of preview.sources) {
          if (source.result === null) continue;
          for (const item of itemsOf(source.result, source.url, preview.display?.items).slice(0, 30)) {
            for (const [key, value] of Object.entries(item)) if (key !== "_url" && key !== "_key" && key !== "url" && (typeof value === "string" || typeof value === "number")) keys.add(key);
          }
        }
        setFields([...keys]);
        setDraft((current) => (current.field ? current : { ...current, field: [...keys].find((key) => /price|prix/i.test(key)) ?? [...keys][0] ?? "" }));
      })
      .catch(() => {});
  }, [schedulerId]);

  const operator = useMemo(() => OPERATORS.find((item) => item.value === draft.operator)!, [draft.operator]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    const res = await apiFetch("/api/alerts", { method: "POST", body: JSON.stringify({ schedulerId, ...draft, value: operator.needsValue ? draft.value : null }) });
    setSaving(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.message ?? "Impossible de créer l’alerte.");
    setAlerts((list) => [...list, data]);
    setDraft((current) => ({ ...current, value: "" }));
  };

  const update = async (alert: Alert, changes: Partial<Alert>) => {
    const res = await apiFetch(`/api/alerts/${alert.id}`, { method: "PATCH", body: JSON.stringify(changes) });
    if (res.ok) {
      const data = await res.json();
      setAlerts((list) => list.map((item) => (item.id === alert.id ? data : item)));
    }
  };

  const remove = async (alert: Alert) => {
    const res = await apiFetch(`/api/alerts/${alert.id}`, { method: "DELETE" });
    if (res.ok) setAlerts((list) => list.filter((item) => item.id !== alert.id));
  };

  return (
    <section className="card flex flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="section-title">Alertes</h2>
        <p className="text-[13px] text-muted">
          Vérifiées après chaque exécution : une notification (et un e-mail si coché) quand la condition devient vraie pour un élément. Vos alertes ne sont visibles que par vous.
        </p>
      </div>

      {alerts.length > 0 && (
        <ul className="flex flex-col divide-y divide-line-soft rounded-xl border border-line">
          {alerts.map((alert) => (
            <li key={alert.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
              <button
                type="button"
                role="switch"
                aria-checked={alert.active}
                aria-label={`Activer l’alerte « ${alert.label} »`}
                onClick={() => update(alert, { active: !alert.active })}
                className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition ${alert.active ? "bg-indigo" : "bg-stone-soft"}`}
              >
                <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${alert.active ? "translate-x-4" : ""}`} />
              </button>
              <span className={`min-w-0 flex-1 text-sm ${alert.active ? "text-ink" : "text-muted"}`}>
                <code className="rounded bg-chip px-1 font-mono text-[12px]">{alert.field}</code> {OPERATORS.find((item) => item.value === alert.operator)?.label} {alert.value && <strong className="font-semibold">{alert.value}</strong>}
                {alert.last_triggered_at && <span className="ml-2 text-xs text-muted">· dernière le {new Date(alert.last_triggered_at).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</span>}
              </span>
              <label className="flex items-center gap-1.5 text-xs text-muted">
                <input type="checkbox" checked={alert.email} onChange={(event) => update(alert, { email: event.target.checked })} />
                e-mail
              </label>
              <button type="button" onClick={() => remove(alert)} aria-label={`Supprimer l’alerte « ${alert.label} »`} className="icon-btn h-8 w-8 hover:bg-danger-tint hover:text-danger-ink">
                <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={create} className="flex flex-wrap items-end gap-2">
        <label className="label min-w-[140px] flex-1">
          Quand le champ
          <input list={`alert-fields-${schedulerId}`} value={draft.field} onChange={(event) => setDraft({ ...draft, field: event.target.value })} placeholder="price" className="input font-mono" required />
          <datalist id={`alert-fields-${schedulerId}`}>{fields.map((field) => <option key={field} value={field} />)}</datalist>
        </label>
        <label className="label min-w-[150px]">
          Condition
          <select value={draft.operator} onChange={(event) => setDraft({ ...draft, operator: event.target.value as Operator })} className="input cursor-pointer">
            {OPERATORS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        {operator.needsValue && (
          <label className="label min-w-[110px] flex-1">
            Valeur
            <input value={draft.value} onChange={(event) => setDraft({ ...draft, value: event.target.value })} placeholder={operator.placeholder} className="input" required />
          </label>
        )}
        <label className="flex min-h-[42px] items-center gap-1.5 text-[13px] text-ink-2">
          <input type="checkbox" checked={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.checked })} />
          Par e-mail
        </label>
        <button type="submit" disabled={saving} className="btn-primary">Ajouter l’alerte</button>
      </form>
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
    </section>
  );
};
