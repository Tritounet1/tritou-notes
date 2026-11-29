import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { Dialog } from "../Dialog";

// Scheduled assistant runs: a prompt the assistant runs on its own, on a schedule.

interface AiSchedule {
  id: number;
  title: string;
  prompt: string;
  cron: string;
  active: boolean;
  email: boolean;
  conversationId: number | null;
  last_run_at: string | null;
  next_run_at: string | null;
  last_error: string | null;
}

const PRESETS = [
  { label: "Chaque jour à 8 h", cron: "0 8 * * *" },
  { label: "Chaque lundi à 8 h", cron: "0 8 * * 1" },
  { label: "Chaque vendredi à 17 h", cron: "0 17 * * 5" },
  { label: "Le 1er du mois à 9 h", cron: "0 9 1 * *" },
  { label: "Toutes les heures", cron: "0 * * * *" },
];

const describe = (cron: string) => PRESETS.find((preset) => preset.cron === cron)?.label ?? cron;
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "—");

const EMPTY = { title: "", prompt: "", cron: PRESETS[1].cron, email: true };

export const AiSchedules = ({ onOpenConversation }: { onOpenConversation: (id: number) => void }) => {
  const [open, setOpen] = useState(false);
  const [schedules, setSchedules] = useState<AiSchedule[] | null>(null);
  const [draft, setDraft] = useState(EMPTY);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  useEffect(() => {
    if (!open) return;
    apiFetch("/api/ai/schedules").then((res) => (res.ok ? res.json() : [])).then(setSchedules).catch(() => setSchedules([]));
  }, [open]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const res = await apiFetch("/api/ai/schedules", { method: "POST", body: JSON.stringify(draft) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.message ?? "Création impossible.");
    setSchedules((list) => [...(list ?? []), data]);
    setDraft(EMPTY);
  };

  const update = async (schedule: AiSchedule, changes: Partial<AiSchedule>) => {
    const res = await apiFetch(`/api/ai/schedules/${schedule.id}`, { method: "PATCH", body: JSON.stringify(changes) });
    if (res.ok) {
      const data = await res.json();
      setSchedules((list) => list?.map((item) => (item.id === schedule.id ? data : item)) ?? null);
    }
  };

  const remove = async (schedule: AiSchedule) => {
    const res = await apiFetch(`/api/ai/schedules/${schedule.id}`, { method: "DELETE" });
    if (res.ok) setSchedules((list) => list?.filter((item) => item.id !== schedule.id) ?? null);
  };

  const runNow = async (schedule: AiSchedule) => {
    const res = await apiFetch(`/api/ai/schedules/${schedule.id}/run`, { method: "POST" });
    setInfo(res.ok ? `« ${schedule.title} » est lancée : vous serez notifié quand la réponse sera prête.` : "Lancement impossible.");
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-[10px] px-2 text-[13px] text-ink-2 transition hover:bg-paper-soft hover:text-ink"
      >
        <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2 2M9 2h6" /></svg>
        Tâches planifiées
      </button>
      {open && (
        <Dialog onClose={() => setOpen(false)} className="modal flex max-h-[85vh] max-w-2xl flex-col gap-4 overflow-y-auto p-6" labelledBy="ai-schedules-title">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h2 id="ai-schedules-title" className="section-title">Tâches planifiées</h2>
              <p className="text-[13px] text-muted">L’assistant exécute ces consignes seul, avec vos droits, dans une conversation dédiée, et vous prévient quand la réponse est prête.</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Fermer" className="icon-btn shrink-0">
              <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </div>

          {info && <p role="status" className="rounded-[10px] bg-neon-tint px-3 py-2 text-[13px] text-neon-ink">{info}</p>}

          {schedules === null ? (
            <p className="py-4 text-center text-sm text-muted">Chargement…</p>
          ) : schedules.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line-strong py-6 text-center text-sm text-muted">Aucune tâche. Créez-en une ci-dessous, ou demandez à l’assistant : « chaque lundi, fais-moi un résumé de mes veilles ».</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line-soft rounded-xl border border-line">
              {schedules.map((schedule) => (
                <li key={schedule.id} className="flex flex-col gap-1.5 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={schedule.active}
                      aria-label={`Activer « ${schedule.title} »`}
                      onClick={() => update(schedule, { active: !schedule.active })}
                      className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition ${schedule.active ? "bg-indigo" : "bg-stone-soft"}`}
                    >
                      <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${schedule.active ? "translate-x-4" : ""}`} />
                    </button>
                    <span className="min-w-0 flex-1 truncate font-medium text-ink">{schedule.title}</span>
                    <span className="pill bg-chip text-ink-2">{describe(schedule.cron)}</span>
                  </div>
                  <p className="line-clamp-2 text-[13px] text-ink-2">{schedule.prompt}</p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span>Dernière : {date(schedule.last_run_at)}</span>
                    <span>Prochaine : {schedule.active ? date(schedule.next_run_at) : "désactivée"}</span>
                    {schedule.last_error && <span className="text-danger-ink">Erreur : {schedule.last_error}</span>}
                    <span className="ml-auto flex gap-1">
                      {schedule.conversationId && (
                        <button type="button" onClick={() => { setOpen(false); onOpenConversation(schedule.conversationId!); }} className="cursor-pointer rounded-md px-1.5 py-0.5 text-indigo-ink hover:bg-indigo-tint">Voir les réponses</button>
                      )}
                      <button type="button" onClick={() => runNow(schedule)} className="cursor-pointer rounded-md px-1.5 py-0.5 text-ink-2 hover:bg-chip">Lancer maintenant</button>
                      <button type="button" onClick={() => remove(schedule)} className="cursor-pointer rounded-md px-1.5 py-0.5 text-danger-ink hover:bg-danger-tint">Supprimer</button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={create} className="flex flex-col gap-3 rounded-xl bg-paper-soft p-4">
            <span className="text-sm font-semibold text-ink">Nouvelle tâche</span>
            <label className="label">
              Titre
              <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Résumé hebdo des veilles" className="input" required />
            </label>
            <label className="label">
              Consigne
              <textarea value={draft.prompt} onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} rows={3} placeholder="Fais le point sur mes planificateurs : prix qui ont changé, URL en erreur, et résume-le en 5 lignes." className="input resize-y py-2" required />
            </label>
            <div className="flex flex-wrap items-end gap-3">
              <label className="label min-w-[200px] flex-1">
                Fréquence
                <select value={PRESETS.some((preset) => preset.cron === draft.cron) ? draft.cron : "custom"} onChange={(event) => setDraft({ ...draft, cron: event.target.value === "custom" ? "" : event.target.value })} className="input cursor-pointer">
                  {PRESETS.map((preset) => <option key={preset.cron} value={preset.cron}>{preset.label}</option>)}
                  <option value="custom">Personnalisée (cron)</option>
                </select>
              </label>
              {!PRESETS.some((preset) => preset.cron === draft.cron) && (
                <label className="label min-w-[140px]">
                  Cron
                  <input value={draft.cron} onChange={(event) => setDraft({ ...draft, cron: event.target.value })} placeholder="0 8 * * 1" className="input font-mono" required />
                </label>
              )}
              <label className="flex min-h-[42px] items-center gap-1.5 text-[13px] text-ink-2">
                <input type="checkbox" checked={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.checked })} />
                Aussi par e-mail
              </label>
              <button type="submit" className="btn-primary">Planifier</button>
            </div>
            {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
          </form>
        </Dialog>
      )}
    </>
  );
};
