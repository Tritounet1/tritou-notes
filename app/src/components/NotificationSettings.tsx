import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { useConfirm } from "../hooks/useConfirm";

// Where notifications are also sent: Telegram, Discord or a webhook, by kind of notification.

type ChannelType = "TELEGRAM" | "DISCORD" | "WEBHOOK";

interface Channel {
  id: number;
  type: ChannelType;
  name: string;
  target: string;
  events: string[];
  active: boolean;
  last_error: string | null;
}

const KINDS: [string, string][] = [
  ["alert", "Alertes de scraping"],
  ["failure", "Échecs de planificateurs"],
  ["reminder", "Rappels de tâches"],
  ["mention", "Mentions et réponses"],
  ["assistant", "Tâches de l’assistant"],
];

const TYPES: { value: ChannelType; label: string; help: string }[] = [
  { value: "TELEGRAM", label: "Telegram", help: "Créez un bot avec @BotFather (jeton), écrivez-lui, puis récupérez l’identifiant de la discussion (par exemple avec @userinfobot)." },
  { value: "DISCORD", label: "Discord", help: "Paramètres du salon › Intégrations › Webhooks › Nouveau webhook, puis copiez son URL." },
  { value: "WEBHOOK", label: "Webhook", help: "Un POST JSON { event, title, body, link, sent_at } ; avec un secret, l’en-tête X-Tritou-Signature contient sha256=HMAC du corps." },
];

const blank = { type: "TELEGRAM" as ChannelType, name: "", botToken: "", chatId: "", url: "", secret: "", events: KINDS.map(([kind]) => kind) };

export const NotificationSettings = ({ onFeedback }: { onFeedback: (message: string, ok?: boolean) => void }) => {
  const [confirm, confirmDialog] = useConfirm();
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [form, setForm] = useState<typeof blank | null>(null);
  const [busy, setBusy] = useState<number | "new" | null>(null);

  const load = () =>
    apiFetch("/api/notification-channels")
      .then((res) => (res.ok ? res.json() : []))
      .then(setChannels)
      .catch(() => setChannels([]));
  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    if (!form) return;
    setBusy("new");
    const config = form.type === "TELEGRAM" ? { botToken: form.botToken, chatId: form.chatId } : { url: form.url, ...(form.type === "WEBHOOK" && form.secret && { secret: form.secret }) };
    const res = await apiFetch("/api/notification-channels", { method: "POST", body: JSON.stringify({ type: form.type, name: form.name, config, events: form.events }) }).catch(() => null);
    setBusy(null);
    if (!res?.ok) return onFeedback((await res?.json().catch(() => null))?.message ?? "Le canal n’a pas pu être ajouté.", false);
    setForm(null);
    onFeedback("Canal ajouté. Envoyez un test pour le vérifier.");
    void load();
  };

  const patch = async (channel: Channel, changes: Partial<Pick<Channel, "events" | "active">>) => {
    setChannels((list) => list?.map((item) => (item.id === channel.id ? { ...item, ...changes } : item)) ?? null);
    const res = await apiFetch(`/api/notification-channels/${channel.id}`, { method: "PUT", body: JSON.stringify(changes) }).catch(() => null);
    if (!res?.ok) {
      onFeedback("La modification n’a pas pu être enregistrée.", false);
      void load();
    }
  };

  const test = async (channel: Channel) => {
    setBusy(channel.id);
    const res = await apiFetch(`/api/notification-channels/${channel.id}/test`, { method: "POST" }).catch(() => null);
    setBusy(null);
    const data = await res?.json().catch(() => null);
    onFeedback(res?.ok ? `Message de test envoyé sur « ${channel.name} ».` : (data?.message ?? "Le test a échoué."), Boolean(res?.ok));
    void load();
  };

  const remove = async (channel: Channel) => {
    if (!(await confirm({ title: "Supprimer ce canal ?", message: `« ${channel.name} » ne recevra plus vos notifications.` }))) return;
    await apiFetch(`/api/notification-channels/${channel.id}`, { method: "DELETE" });
    void load();
  };

  const typeHelp = TYPES.find((type) => type.value === form?.type)?.help;

  return (
    <section className="card flex flex-col gap-5 p-4 sm:p-6">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="section-title">Canaux de notification</h2>
          <p className="text-sm text-muted">Vos notifications arrivent toujours dans l’app (et par e-mail quand c’est demandé). Elles peuvent aussi partir sur Telegram, Discord ou un webhook.</p>
        </div>
        {!form && <button type="button" onClick={() => setForm({ ...blank })} className="btn-primary">Ajouter un canal</button>}
      </div>

      {form && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
          className="flex flex-col gap-3 rounded-2xl border border-line-strong p-4"
        >
          <div className="segmented self-start" role="radiogroup" aria-label="Type de canal">
            {TYPES.map((type) => (
              <button key={type.value} type="button" role="radio" aria-checked={form.type === type.value} onClick={() => setForm({ ...form, type: type.value })} className={`cursor-pointer rounded-[9px] px-3 py-1.5 font-medium ${form.type === type.value ? "bg-paper text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
                {type.label}
              </button>
            ))}
          </div>
          {typeHelp && <p className="text-xs text-muted">{typeHelp}</p>}
          <label className="label">
            Nom
            <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={TYPES.find((type) => type.value === form.type)?.label} className="input" />
          </label>
          {form.type === "TELEGRAM" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="label">
                Jeton du bot
                <input required value={form.botToken} onChange={(event) => setForm({ ...form, botToken: event.target.value })} placeholder="123456:ABC…" autoComplete="off" className="input font-mono text-xs" />
              </label>
              <label className="label">
                Identifiant de la discussion
                <input required value={form.chatId} onChange={(event) => setForm({ ...form, chatId: event.target.value })} placeholder="123456789 ou @canal" className="input font-mono text-xs" />
              </label>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              <label className="label">
                URL {form.type === "DISCORD" ? "du webhook Discord" : "du webhook"}
                <input required type="url" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder={form.type === "DISCORD" ? "https://discord.com/api/webhooks/…" : "https://…"} autoComplete="off" className="input font-mono text-xs" />
              </label>
              {form.type === "WEBHOOK" && (
                <label className="label">
                  Secret (signature, facultatif)
                  <input value={form.secret} onChange={(event) => setForm({ ...form, secret: event.target.value })} autoComplete="off" className="input font-mono text-xs" />
                </label>
              )}
            </div>
          )}
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-[13px] font-medium text-ink">Notifications envoyées</legend>
            {KINDS.map(([kind, label]) => (
              <label key={kind} className="flex cursor-pointer items-center gap-2 text-sm text-ink-2">
                <input type="checkbox" checked={form.events.includes(kind)} onChange={(event) => setForm({ ...form, events: event.target.checked ? [...form.events, kind] : form.events.filter((item) => item !== kind) })} className="h-4 w-4 accent-[var(--color-indigo)]" />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setForm(null)} className="btn-secondary">Annuler</button>
            <button type="submit" disabled={busy === "new"} className="btn-primary">{busy === "new" ? "Ajout…" : "Ajouter"}</button>
          </div>
        </form>
      )}

      {channels === null ? (
        <p className="text-sm text-muted">Chargement…</p>
      ) : channels.length === 0 && !form ? (
        <p className="rounded-xl border border-dashed border-line-strong px-4 py-6 text-center text-sm text-muted">Aucun canal pour l’instant.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {channels.map((channel) => (
            <li key={channel.id} className="flex flex-col gap-3 rounded-2xl border border-line p-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="pill bg-chip text-ink-2">{TYPES.find((type) => type.value === channel.type)?.label}</span>
                <span className="font-semibold text-ink">{channel.name}</span>
                <span className="font-mono text-xs text-muted">{channel.target}</span>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
                    <input type="checkbox" checked={channel.active} onChange={(event) => void patch(channel, { active: event.target.checked })} className="h-4 w-4 accent-[var(--color-indigo)]" />
                    Actif
                  </label>
                  <button type="button" disabled={busy === channel.id} onClick={() => void test(channel)} className="btn-secondary min-h-8 px-2.5 text-xs">{busy === channel.id ? "Envoi…" : "Tester"}</button>
                  <button type="button" onClick={() => void remove(channel)} aria-label={`Supprimer le canal ${channel.name}`} className="btn-danger min-h-8 px-2.5 text-xs">Supprimer</button>
                </div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {KINDS.map(([kind, label]) => (
                  <label key={kind} className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
                    <input type="checkbox" checked={channel.events.includes(kind)} onChange={(event) => void patch(channel, { events: event.target.checked ? [...channel.events, kind] : channel.events.filter((item) => item !== kind) })} className="h-3.5 w-3.5 accent-[var(--color-indigo)]" />
                    {label}
                  </label>
                ))}
              </div>
              {channel.last_error && <p role="alert" className="rounded-lg bg-danger-tint px-3 py-2 text-xs text-danger-ink">Dernier envoi en échec : {channel.last_error}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
