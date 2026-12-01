import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { apiFetch } from "./api";
import { useAuth } from "./hooks/useAuth";
import { usePageTitle } from "./hooks/usePageTitle";
import { notifyDocumentsChanged } from "./utils/documentEvents";
import { readShared } from "./utils/share";
import { isWebUrl, serializeWebLink, youtubeVideo, type WebLink } from "./utils/webLinks";

// "Partager vers Tritou" (installed app, phone share menu): a link, a YouTube video or some text
// becomes a new page, goes at the end of an existing page, or becomes a task.

type Destination = "page" | "append" | "task";

interface PageOption {
  id: number;
  title: string;
  type: "TEXT" | "EXCEL" | "TODO" | "DATABASE";
  icon?: string | null;
}

export const SharePage = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  usePageTitle("Partager vers Tritou");
  const shared = useMemo(() => readShared({ title: params.get("title"), text: params.get("text"), url: params.get("url") }), [params]);
  const [preview, setPreview] = useState<Partial<WebLink> | null>(null);
  const [pages, setPages] = useState<PageOption[]>([]);
  const [destination, setDestination] = useState<Destination>("page");
  const [title, setTitle] = useState(shared.title);
  const [target, setTarget] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    apiFetch("/api/documents")
      .then((res) => (res.ok ? res.json() : []))
      .then(setPages)
      .catch(() => undefined);
    if (!shared.url) return;
    apiFetch(`/api/link-preview?url=${encodeURIComponent(shared.url)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setPreview(data);
        setTitle((current) => current || data.title || "");
      })
      .catch(() => undefined);
  }, [shared.url]);

  const textPages = pages.filter((page) => page.type === "TEXT");
  const lists = pages.filter((page) => page.type === "TODO");
  const choices = destination === "append" ? textPages : destination === "task" ? lists : [];
  const chosen = choices.some((page) => page.id === target) ? target : (choices[0]?.id ?? null);

  /** The Markdown added: the link as a block (video player or preview card), then the text. */
  const content = () => {
    const parts: string[] = [];
    if (shared.url && isWebUrl(shared.url)) {
      parts.push(serializeWebLink({ id: crypto.randomUUID(), url: shared.url, mode: youtubeVideo(shared.url) ? "embed" : "preview", ...(preview && Object.fromEntries(Object.entries(preview).filter(([, value]) => typeof value === "string" && value))) }));
    }
    if (shared.text) parts.push(shared.text);
    return parts.join("\n\n");
  };

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (destination === "page") {
        const res = await apiFetch("/api/documents", { method: "POST", body: JSON.stringify({ title: title.trim() || "Partage", type: "TEXT" }) });
        if (!res.ok) throw new Error("La page n’a pas pu être créée.");
        const page = await res.json();
        await apiFetch(`/api/documents/${page.id}`, { method: "PUT", body: JSON.stringify({ text: content() }) });
        notifyDocumentsChanged();
        navigate(`/document/${page.id}`, { replace: true });
      } else if (destination === "append") {
        if (!chosen) throw new Error("Choisissez une page.");
        const current = await apiFetch(`/api/documents/${chosen}`).then((res) => (res.ok ? res.json() : Promise.reject(new Error("Page introuvable."))));
        const text = `${String(current.text ?? "").trimEnd()}\n\n${title.trim() && !shared.url ? `**${title.trim()}**\n\n` : ""}${content()}\n`;
        const res = await apiFetch(`/api/documents/${chosen}`, { method: "PUT", body: JSON.stringify({ text }) });
        if (!res.ok) throw new Error("La page n’a pas pu être modifiée.");
        navigate(`/document/${chosen}`, { replace: true });
      } else {
        if (!chosen) throw new Error("Choisissez une liste de tâches.");
        const description = [shared.url, shared.text].filter(Boolean).join("\n");
        const res = await apiFetch(`/api/todos/${chosen}`, { method: "POST", body: JSON.stringify({ title: title.trim() || shared.text.slice(0, 120) || "À voir", description }) });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "La tâche n’a pas pu être ajoutée.");
        navigate(`/document/${chosen}`, { replace: true });
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Le partage a échoué.");
      setBusy(false);
    }
  };

  if (!shared.url && !shared.text && !shared.title)
    return <p className="px-6 py-24 text-center text-muted">Rien à partager : utilisez « Partager » depuis une autre app, puis choisissez Tritou.</p>;

  const options: [Destination, string, boolean][] = [
    ["page", "Nouvelle page", hasPermission("createDocument")],
    ["append", "Ajouter à une page", hasPermission("modifyDocument") && textPages.length > 0],
    ["task", "Nouvelle tâche", hasPermission("modifyDocument") && lists.length > 0],
  ];
  const video = shared.url ? youtubeVideo(shared.url) : null;

  return (
    <div className="mx-auto flex max-w-[560px] flex-col gap-5 px-5 pt-6 pb-16 sm:pt-10">
      <h1 className="page-title">Partager vers Tritou</h1>

      <div className="flex gap-3 rounded-2xl border border-line bg-paper-soft p-3">
        {(preview?.image || video) && <img src={video?.images[1] ?? preview?.image} alt="" referrerPolicy="no-referrer" className="h-16 w-24 shrink-0 rounded-lg object-cover" />}
        <div className="flex min-w-0 flex-col gap-1">
          <span className="truncate text-sm font-semibold text-ink">{preview?.title || shared.title || shared.url || "Texte partagé"}</span>
          {shared.url && <span className="truncate font-mono text-xs text-muted">{shared.url}</span>}
          {shared.text && <span className="line-clamp-3 text-sm text-ink-2">{shared.text}</span>}
        </div>
      </div>

      <div role="radiogroup" aria-label="En faire" className="grid grid-cols-3 gap-2">
        {options.map(([value, label, enabled]) => (
          <button key={value} type="button" role="radio" aria-checked={destination === value} disabled={!enabled} onClick={() => setDestination(value)} className={`min-h-11 cursor-pointer rounded-xl border px-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${destination === value ? "border-indigo bg-indigo-tint text-indigo-ink" : "border-line text-ink-2 hover:bg-paper-soft"}`}>
            {label}
          </button>
        ))}
      </div>

      {destination !== "append" && (
        <label className="label">
          {destination === "task" ? "Tâche" : "Titre de la page"}
          <input value={title} onChange={(event) => setTitle(event.target.value)} className="input" placeholder={destination === "task" ? "Regarder la vidéo…" : "Sans titre"} />
        </label>
      )}
      {destination !== "page" && (
        <label className="label">
          {destination === "task" ? "Liste" : "Page"}
          <select value={chosen ?? ""} onChange={(event) => setTarget(Number(event.target.value))} className="input">
            {choices.map((page) => <option key={page.id} value={page.id}>{page.icon ? `${page.icon} ` : ""}{page.title || "Sans titre"}</option>)}
          </select>
        </label>
      )}

      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => navigate("/dashboard", { replace: true })} className="btn-secondary">Annuler</button>
        <button type="button" disabled={busy} onClick={() => void submit()} className="btn-primary">{busy ? "Ajout…" : "Ajouter"}</button>
      </div>
    </div>
  );
};
