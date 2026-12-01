import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePageTitle } from "../hooks/usePageTitle";
import { Link, useSearchParams } from "react-router-dom";
import { apiFetch } from "../api";
import { useAuth } from "../hooks/useAuth";
import { useConfirm } from "../hooks/useConfirm";
import { notifyDocumentsChanged, notifySchedulersChanged } from "../utils/documentEvents";
import { AssistantMessage, LiveReplyView, UserMessage, type ChatAction, type DisplayMessage } from "./ai/ChatMessages";
import { ConversationList, type ConversationSummary } from "./ai/ConversationList";
import { AiSchedules } from "./ai/AiSchedules";
import { ModelPicker } from "./ai/ModelPicker";
import { loadPages, matchPages, MAX_MENTIONS, mentionAt, type MentionedPage } from "./ai/pageMentions";

interface Usage {
  tokensIn: number;
  tokensOut: number;
  cost: number;
}

const formatTokens = (count: number) => (count >= 1000 ? `${(count / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} k` : String(count));
const formatCost = (cost: number) => `${cost.toLocaleString("fr-FR", { maximumFractionDigits: cost < 0.01 ? 4 : 2 })} $`;

interface AiStatus {
  configured: boolean;
  textModel: string | null;
}

interface AiChatProps {
  /** The page the chat is about, or null for global conversations (Assistant page). */
  documentId: number | null;
  /** "page": full Assistant page with a sidebar of conversations; "panel": beside a document. */
  variant: "panel" | "page";
  onClose?: () => void;
  /** Called with the ids of pages the assistant created or modified. */
  onDocumentsChanged?: (ids: number[]) => void;
}

const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,application/pdf,text/*,.md,.markdown,.csv,.tsv,.json,.xml,.yaml,.yml,.toml,.sql,.log,.js,.ts,.tsx,.jsx,.py,.sh,.html,.css";
const NEW_TITLE = "Nouvelle conversation";

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** In-progress assistant reply, filled from the server-sent events. */
interface LiveReply {
  text: string;
  actions: ChatAction[];
  /** Tool currently running, if any. */
  tool: string | null;
}

type StreamEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string }
  | { type: "action"; summary: string; ok: boolean }
  | { type: "done"; messages: DisplayMessage[]; turns?: AiTurn[]; changedDocumentIds: number[]; treeChanged?: boolean; title?: string; usage?: Usage }
  | { type: "error"; message: string; messages?: DisplayMessage[]; turns?: AiTurn[]; changedDocumentIds?: number[]; treeChanged?: boolean };

/** What one reply did to pages (it can be undone). */
interface AiTurn {
  id: number;
  afterMessageId: number;
  changes: { documentId: number; title: string; kind: "created" | "edited" | "trashed" }[];
  undone_at: string | null;
}

const TOOL_LABELS: Record<string, string> = {
  list_pages: "Liste des pages",
  search_pages: "Recherche dans les pages",
  read_page: "Lecture de la page",
  create_page: "Création d’une page",
  edit_page: "Modification de la page",
  append_to_page: "Ajout de contenu",
  rewrite_page: "Réécriture de la page",
  move_page: "Déplacement de la page",
  update_todos: "Mise à jour des tâches",
  set_cells: "Mise à jour du tableur",
  list_schedulers: "Lecture des planificateurs",
  read_scheduler: "Lecture du planificateur",
  create_scheduler: "Création d’un planificateur",
  update_scheduler: "Mise à jour du planificateur",
  add_scheduler_url: "Ajout d’une URL au planificateur",
  remove_scheduler_url: "Retrait d’une URL du planificateur",
  delete_scheduler: "Suppression du planificateur",
  list_scrapers: "Lecture des scrapers",
  read_scraper: "Lecture du scraper",
  create_scraper: "Création d’un scraper",
  update_scraper: "Mise à jour du scraper",
  delete_scraper: "Suppression du scraper",
  list_instances: "Lecture des instances",
  read_instance: "Lecture de l’instance",
  run_scrape: "Lancement du scrape",
  run_scheduler: "Lancement du planificateur",
  wait_for_instance: "Scrape en cours",
  delete_instance: "Suppression de l’instance",
  list_folders: "Lecture des dossiers",
  create_folder: "Création d’un dossier",
  update_folder: "Mise à jour du dossier",
  delete_folder: "Suppression du dossier",
  delete_page: "Mise à la corbeille",
  list_trash: "Lecture de la corbeille",
  restore_page: "Restauration de la page",
  list_alerts: "Lecture des alertes",
  create_alert: "Création d’une alerte",
  delete_alert: "Suppression d’une alerte",
  list_ai_schedules: "Lecture des tâches planifiées",
  create_ai_schedule: "Planification d’une tâche",
  delete_ai_schedule: "Suppression d’une tâche planifiée",
  list_agenda: "Lecture de l’agenda",
  scheduler_changes: "Comparaison des exécutions",
  set_page_appearance: "Apparence de la page",
  list_versions: "Lecture de l’historique",
  restore_version: "Restauration d’une version",
  list_notifications: "Lecture des notifications",
  list_users: "Lecture des utilisateurs",
  update_user_permissions: "Mise à jour des permissions",
};

/** Parses a text/event-stream body into its `data:` JSON payloads. */
async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let boundary: number;
    while ((boundary = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = chunk.split("\n").find((line) => line.startsWith("data: "));
      if (data) yield JSON.parse(data.slice(6));
    }
  }
}

const errorMessage = async (res: Response) => (await res.json().catch(() => null))?.message ?? `Erreur ${res.status}`;

const sparkle = <path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8z" />;

const Icon = ({ children, className = "h-4 w-4" }: { children: ReactNode; className?: string }) => (
  <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

const SUGGESTIONS = {
  global: [
    { icon: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>, text: "Quelles pages parlent de … ?" },
    { icon: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>, text: "Crée un planificateur qui suit le prix de … chaque jour" },
    { icon: <path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6" />, text: "Fais le point sur mes planificateurs et scrapers" },
    { icon: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="m8 12 3 3 5-6" /></>, text: "Crée une liste de tâches pour …" },
  ],
  page: [
    { icon: <path d="M4 6h16M4 12h10M4 18h7" />, text: "Résume cette page" },
    { icon: <path d="m4 20 4-1L19 8l-3-3L5 16zM14 7l3 3" />, text: "Corrige l’orthographe de cette page" },
    { icon: <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M12 11v6M9 14h6" />, text: "Crée une sous-page avec un plan détaillé" },
  ],
};

/** Button showing the current conversation, opening the list in a popover. */
const ConversationPicker = ({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: (open: boolean) => void; children: ReactNode }) => {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) onToggle(false);
    };
    const escape = (event: KeyboardEvent) => event.key === "Escape" && onToggle(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open, onToggle]);
  return (
    // The popover is placed against the header (positioned ancestor), across its whole width.
    <div ref={root} className="min-w-0 flex-1">
      <button
        type="button"
        onClick={() => onToggle(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex h-8 w-full max-w-full cursor-pointer items-center gap-1.5 rounded-lg px-2 text-left text-[13px] text-ink transition hover:bg-chip"
      >
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></Icon>
        <span className="min-w-0 truncate font-medium">{title}</span>
        <Icon className={`h-3.5 w-3.5 shrink-0 text-muted transition ${open ? "rotate-180" : ""}`}><path d="m6 9 6 6 6-6" /></Icon>
      </button>
      {open && (
        <div role="dialog" aria-label="Conversations" className="absolute inset-x-2 top-full z-40 mt-1 flex max-h-[60vh] max-w-[360px] flex-col rounded-[14px] bg-paper p-2 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          {children}
        </div>
      )}
    </div>
  );
};

// Remembered on this device: the conversation open last (per page, or the Assistant page) and
// the text being typed in each conversation, so coming back finds both as they were left.
const stored = {
  get: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string | null) => {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      // Private browsing or storage full: not remembered.
    }
  },
};
const lastKey = (scope: string) => `ai-chat:last:${scope}`;
const draftKey = (scope: string, id: number | null) => `ai-chat:draft:${scope}:${id ?? "new"}`;

/** Assistant chat with conversations, attachments and tool actions; used beside a document and on /assistant. */
export const AiChat = ({ documentId, variant, onClose, onDocumentsChanged }: AiChatProps) => {
  const { isAdmin } = useAuth();
  const [confirm, confirmDialog] = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [turns, setTurns] = useState<AiTurn[]>([]);
  const [undoing, setUndoing] = useState<number | null>(null);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [live, setLive] = useState<LiveReply | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Model of the open conversation (null: workspace default) and what it used so far.
  const [model, setModel] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  // This month's budget of the user, when one is set.
  const [budget, setBudget] = useState<{ used: number; limit: number | null } | null>(null);
  const refreshBudget = useCallback(() => {
    apiFetch("/api/ai/budget").then((res) => (res.ok ? res.json() : null)).then((data) => data && setBudget({ used: data.used, limit: data.limit })).catch(() => undefined);
  }, []);
  useEffect(() => {
    refreshBudget();
  }, [refreshBudget]);
  // Pages mentioned with "@" (sent as context), and the "@" menu being typed.
  const [mentions, setMentions] = useState<MentionedPage[]>([]);
  const [mention, setMention] = useState<{ start: number; query: string; pages: MentionedPage[]; selected: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Follow new content only while the reader is at the bottom (not while reading back).
  const stickRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // A conversation created by send() already shows its optimistic messages: don't reload it.
  const createdRef = useRef<number | null>(null);
  const activeIdRef = useRef<number | null>(null);
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const isPage = variant === "page";
  const scope = documentId === null ? "none" : String(documentId);
  const urlConversation = isPage ? Number(searchParams.get("c")) || null : null;
  const restoredRef = useRef(false);
  // The Assistant page's tab: the open conversation.
  const conversationTitle = activeId === null ? "Nouvelle conversation" : conversations.find((c) => c.id === activeId)?.title;
  usePageTitle(isPage ? conversationTitle || "Conversation" : undefined, "Assistant IA");

  useEffect(() => {
    // Another page: nothing is remembered for it until its own conversation is restored.
    restoredRef.current = false;
    apiFetch("/api/ai/status").then((res) => (res.ok ? res.json() : null)).then(setStatus).catch(() => setStatus(null));
    apiFetch(`/api/ai/conversations?documentId=${scope}`)
      .then((res) => (res.ok ? res.json() : []))
      .then((list: ConversationSummary[]) => {
        setConversations(list);
        // The conversation in the URL, else the one open last here (none when a prompt starts
        // a new one); a page panel falls back to the latest conversation about that page.
        const last = Number(stored.get(lastKey(scope))) || null;
        const wanted = urlConversation ?? (searchParams.get("prompt") ? null : last);
        const exists = (id: number | null) => id !== null && list.some((c) => c.id === id);
        setActiveId(exists(wanted) ? wanted : isPage ? null : (list[0]?.id ?? null));
        restoredRef.current = true;
      })
      .catch(() => setError("Impossible de charger les conversations."));
    // The URL is read once per scope; later changes come from selecting a conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  // Remembers the open conversation (once the stored one has been restored).
  useEffect(() => {
    if (restoredRef.current) stored.set(lastKey(scope), activeId === null ? null : String(activeId));
  }, [activeId, scope]);

  // The text typed in each conversation: restored when switching to it, saved as it changes.
  const draftOwner = useRef(draftKey(scope, null));
  useEffect(() => {
    draftOwner.current = draftKey(scope, activeId);
    setInput(stored.get(draftOwner.current) ?? "");
  }, [activeId, scope]);
  useEffect(() => {
    stored.set(draftOwner.current, input.trim() ? input : null);
  }, [input]);

  // Keeps the open conversation in the URL of the Assistant page (reload, back button).
  useEffect(() => {
    if (!isPage) return;
    const current = searchParams.get("c");
    const wanted = activeId === null ? null : String(activeId);
    if (current === wanted) return;
    setSearchParams(wanted ? { c: wanted } : {}, { replace: true });
  }, [activeId, isPage, searchParams, setSearchParams]);

  useEffect(() => {
    if (activeId === null) {
      setMessages([]);
      setTurns([]);
      setUsage(null);
      return;
    }
    if (createdRef.current === activeId) {
      createdRef.current = null;
      return;
    }
    stickRef.current = true;
    apiFetch(`/api/ai/conversations/${activeId}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(await errorMessage(res));
        return res.json();
      })
      .then((data) => {
        setMessages(data.messages);
        setTurns(data.turns ?? []);
        setModel(data.model ?? null);
        setUsage(data.tokens_in || data.tokens_out ? { tokensIn: data.tokens_in, tokensOut: data.tokens_out, cost: data.cost } : null);
      })
      .catch(() => setError("Impossible de charger cette conversation."));
  }, [activeId]);

  useEffect(() => {
    const element = scrollRef.current;
    if (element && stickRef.current) element.scrollTo({ top: element.scrollHeight, behavior: sending ? "smooth" : "auto" });
  }, [messages, sending, live]);

  // Leaving the page cancels a running reply (the server then stops the model too).
  useEffect(() => () => abortRef.current?.abort(), []);

  const addFiles = (incoming: File[]) => {
    setError("");
    const next = [...files, ...incoming];
    const tooBig = incoming.find((file) => file.size > MAX_FILE_BYTES);
    if (tooBig) return setError(`${tooBig.name} dépasse 10 Mo.`);
    if (next.length > MAX_FILES) return setError(`${MAX_FILES} fichiers maximum par message.`);
    setFiles(next);
  };

  const select = (id: number | null) => {
    if (sending) return;
    if (id === null) setModel(null);
    setActiveId(id);
    setError("");
    setPickerOpen(false);
    if (id === null) setTimeout(() => textareaRef.current?.focus());
  };

  const rename = async (id: number, title: string) => {
    const res = await apiFetch(`/api/ai/conversations/${id}`, { method: "PATCH", body: JSON.stringify({ title }) });
    if (!res.ok) return setError(await errorMessage(res));
    setConversations((list) => list.map((c) => (c.id === id ? { ...c, title } : c)));
  };

  const remove = async (id: number) => {
    const title = conversations.find((c) => c.id === id)?.title ?? "";
    const ok = await confirm({ title: "Supprimer cette conversation ?", message: `« ${title} » sera définitivement supprimée. Les pages modifiées par l’assistant ne changent pas.` });
    if (!ok) return;
    const res = await apiFetch(`/api/ai/conversations/${id}`, { method: "DELETE" });
    if (!res.ok) return setError(await errorMessage(res));
    stored.set(draftKey(scope, id), null);
    const rest = conversations.filter((c) => c.id !== id);
    setConversations(rest);
    if (id === activeId) setActiveId(isPage ? null : (rest[0]?.id ?? null));
  };

  // /assistant?prompt=…: sent once the assistant is ready (e.g. "Créer avec l'assistant" on Scrapers).
  const promptParam = variant === "page" ? searchParams.get("prompt") : null;
  const promptSent = useRef(false);
  useEffect(() => {
    if (!promptParam || promptSent.current || !status) return;
    promptSent.current = true;
    setSearchParams((params) => {
      params.delete("prompt");
      return params;
    }, { replace: true });
    // Without a configured model, the request waits in the field.
    if (status.configured) void send(promptParam);
    else setInput(promptParam);
    // send reads the latest state when it runs; it is only triggered once here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptParam, status]);

  /** Undoes what a reply did to pages (asks first when some of them changed since). */
  const undoTurn = async (turn: AiTurn, force = false) => {
    setUndoing(turn.id);
    setError("");
    try {
      const res = await apiFetch(`/api/ai/turns/${turn.id}/undo`, { method: "POST", body: JSON.stringify({ force }) });
      if (!res.ok) throw new Error(await errorMessage(res));
      const result = await res.json();
      if (!result.done) {
        setUndoing(null);
        const ok = await confirm({
          title: "Annuler quand même ?",
          message: `${result.modified.join(", ")} ${result.modified.length > 1 ? "ont été modifiées" : "a été modifiée"} depuis cette réponse. Annuler remettra la version d’avant la réponse et retirera ces modifications plus récentes (elles restent dans l’historique).`,
        });
        if (ok) await undoTurn(turn, true);
        return;
      }
      setTurns((list) => list.map((item) => (item.id === turn.id ? { ...item, undone_at: new Date().toISOString() } : item)));
      notifyDocumentsChanged();
      if (result.documentIds?.length) onDocumentsChanged?.(result.documentIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : "L’annulation a échoué.");
    } finally {
      setUndoing(null);
    }
  };

  const send = async (text = input) => {
    const content = text.trim();
    if ((!content && !files.length && !mentions.length) || sending) return;
    setSending(true);
    setError("");
    stickRef.current = true;
    const pending = files;
    const pages = mentions;
    // Optimistic bubble while the assistant works (tool loops can take a while).
    setMessages((list) => [...list, { id: -Date.now(), role: "user", text: content, attachments: [...pages.map((page) => `@${page.title || "Sans titre"}`), ...pending.map((f) => f.name)], actions: [] }]);
    setInput("");
    setFiles([]);
    setMentions([]);
    setMention(null);
    if (textareaRef.current) textareaRef.current.style.height = "";
    try {
      let conversationId = activeId;
      if (conversationId === null) {
        const res = await apiFetch("/api/ai/conversations", { method: "POST", body: JSON.stringify({ documentId }) });
        if (!res.ok) throw new Error(await errorMessage(res));
        const created: ConversationSummary = await res.json();
        conversationId = created.id;
        // A model chosen before the first message applies to the new conversation.
        if (model) await apiFetch(`/api/ai/conversations/${created.id}`, { method: "PATCH", body: JSON.stringify({ model }) });
        setConversations((list) => [created, ...list]);
        createdRef.current = created.id;
        setActiveId(created.id);
      }
      const attachments = await Promise.all(pending.map(async (file) => ({ name: file.name, data: await readAsDataUrl(file) })));
      const controller = new AbortController();
      abortRef.current = controller;
      const res = await apiFetch(`/api/ai/conversations/${conversationId}/messages`, {
        method: "POST",
        body: JSON.stringify({ text: content || (pages.length ? "Voici la page." : ""), attachments, pageIds: pages.map((page) => page.id) }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(await errorMessage(res));
      // The conversation moves to the top of the list, titled after its first message.
      setConversations((list) => {
        const current = list.find((c) => c.id === conversationId);
        if (!current) return list;
        const updated = { ...current, updated_at: new Date().toISOString(), title: current.title === NEW_TITLE && content ? content.slice(0, 60) : current.title };
        return [updated, ...list.filter((c) => c.id !== conversationId)];
      });

      let reply: LiveReply = { text: "", actions: [], tool: null };
      setLive(reply);
      let afterTools = false;
      let schedulersTouched = false;
      for await (const event of readEvents(res.body)) {
        if (event.type === "text") {
          // A new answer step after tool calls starts a new paragraph, like the saved message.
          const separator = afterTools && reply.text ? "\n\n" : "";
          afterTools = false;
          reply = { ...reply, text: reply.text + separator + event.text };
        } else if (event.type === "tool") {
          if (/scheduler|scrape/.test(event.name)) schedulersTouched = true;
          reply = { ...reply, tool: event.name };
        } else if (event.type === "action") {
          afterTools = true;
          reply = { ...reply, tool: null, actions: [...reply.actions, { summary: event.summary, ok: event.ok }] };
        } else {
          if (event.messages) setMessages(event.messages);
          if (event.turns) setTurns(event.turns);
          if (event.type === "done" && event.usage) setUsage(event.usage);
          refreshBudget();
          // Short title written by the model for a new conversation.
          if (event.type === "done" && event.title) {
            const title = event.title;
            setConversations((list) => list.map((c) => (c.id === conversationId ? { ...c, title } : c)));
          }
          if (event.changedDocumentIds?.length || event.treeChanged) notifyDocumentsChanged();
          if (event.changedDocumentIds?.length) onDocumentsChanged?.(event.changedDocumentIds);
          if (schedulersTouched) notifySchedulersChanged();
          if (event.type === "error") setError(event.message);
          break;
        }
        setLive(reply);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // Stopped by the user: reload what the server kept (the question, any finished tool steps).
        if (activeIdRef.current !== null) {
          apiFetch(`/api/ai/conversations/${activeIdRef.current}`).then((r) => (r.ok ? r.json() : null)).then((d) => d && setMessages(d.messages)).catch(() => setError("Réponse arrêtée ; la conversation n’a pas pu être rechargée."));
        }
      } else {
        setError(err instanceof Error ? err.message : "Erreur");
        setInput(content);
        setFiles(pending);
        setMentions(pages);
        setMessages((list) => list.filter((m) => m.id >= 0));
      }
    } finally {
      abortRef.current = null;
      setLive(null);
      setSending(false);
    }
  };

  /** Opens, updates or closes the "@" menu from the text before the caret. */
  const updateMention = (text: string, caret: number) => {
    const found = mentionAt(text, caret);
    if (!found || mentions.length >= MAX_MENTIONS) return setMention(null);
    void loadPages().then((all) => setMention((current) => ({ ...found, pages: matchPages(all, found.query, mentions), selected: current?.query === found.query ? current.selected : 0 })));
  };

  const chooseMention = (page: MentionedPage) => {
    if (!mention) return;
    const caret = textareaRef.current?.selectionStart ?? input.length;
    setInput(input.slice(0, mention.start) + input.slice(caret));
    setMentions((list) => [...list, page]);
    setMention(null);
    setTimeout(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(mention.start, mention.start);
    });
  };

  const notConfigured = status !== null && (!status.configured || !status.textModel);
  const modelLabel = status?.textModel?.split("/").pop();
  const activeTitle = conversations.find((c) => c.id === activeId)?.title ?? NEW_TITLE;
  const suggestions = documentId === null ? SUGGESTIONS.global : SUGGESTIONS.page;

  const list = (autoFocus = false) => (
    <ConversationList conversations={conversations} activeId={activeId} onSelect={select} onRename={rename} onDelete={remove} autoFocus={autoFocus} />
  );

  const newButton = (compact: boolean) => (
    <button
      type="button"
      onClick={() => select(null)}
      disabled={sending}
      aria-label="Nouvelle conversation"
      title="Nouvelle conversation"
      className={compact
        ? "icon-btn h-8 w-8 shrink-0 rounded-lg disabled:opacity-40"
        : "flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-ink text-[13px] font-semibold text-white transition hover:bg-ink-2 disabled:opacity-40"}
    >
      <Icon className="h-4 w-4"><path d="M12 5v14M5 12h14" /></Icon>
      {!compact && "Nouvelle conversation"}
    </button>
  );

  const width = isPage ? "mx-auto w-full max-w-[760px] px-5 sm:px-8" : "w-full px-4";

  const body = notConfigured ? (
    <div className="m-auto flex max-w-xs flex-col items-center gap-2 px-4 text-center text-muted">
      <span className="font-semibold text-ink">L’assistant n’est pas configuré</span>
      {isAdmin ? (
        <span>
          Ajoutez une clé OpenRouter et choisissez un modèle dans{" "}
          <Link to="/settings?tab=ai" className="text-indigo-ink underline underline-offset-2">Paramètres</Link>.
        </span>
      ) : (
        <span>Demandez à un administrateur d’ajouter une clé OpenRouter.</span>
      )}
    </div>
  ) : messages.length === 0 && !sending ? (
    <div className={`m-auto flex flex-col items-center gap-5 py-8 ${width}`}>
      <span aria-hidden="true" className="flex h-12 w-12 -rotate-6 items-center justify-center rounded-[14px] bg-ink text-neon">
        <Icon className="h-6 w-6">{sparkle}<path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z" /></Icon>
      </span>
      <div className="flex flex-col items-center gap-1 text-center">
        <p className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink">{documentId === null ? "Que veux-tu faire ?" : "Une question sur cette page ?"}</p>
        <p className="max-w-md text-[13px] text-muted">
          {documentId === null
            ? "L’assistant pilote toute l’app : pages, dossiers, to-do, tableurs, scrapers et planificateurs. Il te donne aussi les liens vers ce dont il parle."
            : "L’assistant connaît cette page et peut la modifier, comme le reste de l’app."}
        </p>
      </div>
      <div className={`grid w-full gap-2 ${isPage ? "sm:grid-cols-2" : ""}`}>
        {suggestions.map((suggestion) => (
          <button
            key={suggestion.text}
            type="button"
            onClick={() => {
              setInput(suggestion.text);
              textareaRef.current?.focus();
            }}
            className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-paper px-3 py-2.5 text-left text-[13px] text-ink-2 transition hover:border-indigo-soft hover:bg-indigo-tint/40 hover:text-ink"
          >
            <span className="mt-px text-muted"><Icon className="h-4 w-4">{suggestion.icon}</Icon></span>
            {suggestion.text}
          </button>
        ))}
      </div>
    </div>
  ) : (
    <div className={`flex flex-col gap-6 py-6 ${width}`}>
      {messages.map((m, index) => {
        if (m.role === "user") return <UserMessage key={m.id} message={m} />;
        // The reply's changes: the turn recorded right before this bubble's first message.
        const previous = messages[index - 1];
        const turn = turns.find((item) => item.afterMessageId < m.id && (!previous || item.afterMessageId >= previous.id));
        return (
          <div key={m.id} className="flex flex-col gap-2">
            <AssistantMessage message={m} />
            {turn && (
              <div className="flex flex-wrap items-center gap-2 pl-1 text-xs text-muted">
                {turn.undone_at ? (
                  <span>↩ Modifications annulées</span>
                ) : (
                  <button
                    type="button"
                    disabled={undoing !== null}
                    onClick={() => void undoTurn(turn)}
                    title={turn.changes.map((change) => `${change.kind === "created" ? "Créée" : change.kind === "trashed" ? "Mise à la corbeille" : "Modifiée"} : ${change.title || "Sans titre"}`).join("\n")}
                    className="cursor-pointer rounded-lg border border-line-strong bg-paper px-2.5 py-1 font-medium text-ink-2 hover:bg-paper-soft hover:text-ink disabled:opacity-50"
                  >
                    {undoing === turn.id ? "Annulation…" : `↩ Annuler les modifications (${turn.changes.length} page${turn.changes.length > 1 ? "s" : ""})`}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {sending && (
        <LiveReplyView
          text={live?.text ?? ""}
          actions={live?.actions ?? []}
          status={live?.tool ? `${TOOL_LABELS[live.tool] ?? live.tool}…` : !live?.text ? "Réflexion…" : null}
        />
      )}
    </div>
  );

  const composer = (
    <div className={`pb-3 pt-2 ${width}`}>
      {error && <p role="alert" className="mb-2 rounded-[10px] bg-danger-tint px-3 py-2 text-[13px] text-danger-ink">{error}</p>}
      {mention && mention.pages.length > 0 && (
        <ul role="listbox" aria-label="Pages" className="mb-1.5 flex max-h-60 flex-col overflow-y-auto rounded-[14px] bg-paper p-1.5 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          {mention.pages.map((page, index) => (
            <li key={page.id} role="option" aria-selected={index === mention.selected}>
              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  chooseMention(page);
                }}
                className={`flex w-full cursor-pointer items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[13px] ${index === mention.selected ? "bg-indigo-tint text-ink" : "text-ink-2 hover:bg-paper-soft"}`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-muted"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5" /></Icon>
                <span className="truncate">{page.title || "Sans titre"}</span>
                <span className="ml-auto shrink-0 text-[11px] text-muted">{page.type === "TODO" ? "To-do" : page.type === "EXCEL" ? "Tableur" : page.type === "DATABASE" ? "Base" : "Page"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 rounded-2xl border border-line-strong bg-paper px-3.5 pb-2 pt-3 shadow-[0_8px_24px_-16px_rgba(28,27,25,0.4)] transition focus-within:border-indigo focus-within:ring-4 focus-within:ring-indigo-tint">
        {mentions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {mentions.map((page) => (
              <span key={page.id} className="flex items-center gap-1 rounded-md bg-indigo-tint py-0.5 pl-2 pr-1 text-[12px] font-medium text-indigo-ink">
                <Icon className="h-3 w-3"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5" /></Icon>
                {page.title || "Sans titre"}
                <button type="button" onClick={() => setMentions(mentions.filter((other) => other.id !== page.id))} aria-label={`Retirer ${page.title || "Sans titre"}`} className="cursor-pointer rounded p-0.5 hover:bg-indigo-soft">
                  <Icon className="h-3 w-3"><path d="M6 6l12 12M18 6 6 18" /></Icon>
                </button>
              </span>
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {files.map((file, index) => (
              <span key={`${file.name}-${index}`} className="flex items-center gap-1 rounded-md bg-chip py-0.5 pl-2 pr-1 font-mono text-[11px] text-ink-2">
                {file.name}
                <button type="button" onClick={() => setFiles(files.filter((_, i) => i !== index))} aria-label={`Retirer ${file.name}`} className="cursor-pointer rounded p-0.5 hover:bg-line-strong">
                  <Icon className="h-3 w-3"><path d="M6 6l12 12M18 6 6 18" /></Icon>
                </button>
              </span>
            ))}
          </div>
        )}
        <label htmlFor={`ai-input-${scope}`} className="sr-only">Message</label>
        <textarea
          id={`ai-input-${scope}`}
          ref={textareaRef}
          rows={1}
          value={input}
          autoFocus={isPage}
          disabled={notConfigured}
          onChange={(e) => {
            setInput(e.target.value);
            updateMention(e.target.value, e.target.selectionStart);
            e.target.style.height = "auto";
            e.target.style.height = `${Math.min(e.target.scrollHeight, 200)}px`;
          }}
          onKeyDown={(e) => {
            if (mention && mention.pages.length) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const step = e.key === "ArrowDown" ? 1 : -1;
                setMention({ ...mention, selected: (mention.selected + step + mention.pages.length) % mention.pages.length });
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                chooseMention(mention.pages[mention.selected]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMention(null);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          onPaste={(e) => {
            const pasted = Array.from(e.clipboardData.files);
            if (pasted.length) {
              e.preventDefault();
              addFiles(pasted);
            }
          }}
          onBlur={() => setTimeout(() => setMention(null), 150)}
          placeholder={documentId === null ? "Demande quelque chose à l’assistant… (@ pour joindre une page)" : "Pose une question sur cette page… (@ pour joindre une autre page)"}
          className="min-h-6 resize-none bg-transparent text-[14px] leading-[1.55] text-ink outline-none placeholder:text-muted/70"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <input ref={fileInputRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
            <button type="button" onClick={() => fileInputRef.current?.click()} disabled={notConfigured} aria-label="Joindre des fichiers" title="Joindre des images, PDF ou fichiers texte" className="icon-btn -ml-1.5 h-8 w-8 shrink-0 rounded-lg">
              <Icon><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7" /></Icon>
            </button>
            {modelLabel && (
              <ModelPicker
                value={model}
                defaultModel={status?.textModel ?? null}
                disabled={sending}
                onChange={(next) => {
                  setModel(next);
                  if (activeId !== null) void apiFetch(`/api/ai/conversations/${activeId}`, { method: "PATCH", body: JSON.stringify({ model: next }) });
                }}
              />
            )}
            {budget?.limit != null && (
              <span
                className={`shrink-0 font-mono text-[11px] ${budget.used >= budget.limit ? "text-danger-ink" : budget.used >= budget.limit * 0.8 ? "text-coral-ink" : "text-muted"}`}
                title="Votre budget d’IA ce mois-ci"
              >
                {Math.round((budget.used / budget.limit) * 100)} % du budget
              </span>
            )}
            {usage && (
              <span className="shrink-0 font-mono text-[11px] text-muted" title={`${usage.tokensIn.toLocaleString("fr-FR")} tokens envoyés, ${usage.tokensOut.toLocaleString("fr-FR")} reçus`}>
                {formatTokens(usage.tokensIn + usage.tokensOut)} tokens{usage.cost > 0 ? ` · ${formatCost(usage.cost)}` : ""}
              </span>
            )}
            {isPage && <span className="hidden truncate text-[11px] text-muted/80 lg:inline">Entrée pour envoyer · Maj+Entrée pour aller à la ligne</span>}
          </div>
          {sending ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              aria-label="Arrêter la réponse"
              title="Arrêter"
              className="flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-ink text-white transition hover:bg-ink-2"
            >
              <svg aria-hidden="true" className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void send()}
              disabled={notConfigured || (!input.trim() && !files.length && !mentions.length)}
              aria-label="Envoyer"
              className="flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-indigo text-white transition hover:bg-indigo-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Icon className="h-4 w-4"><path d="M12 19V5M5 12l7-7 7 7" /></Icon>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const chat = (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="relative flex items-center gap-1.5 border-b border-line-soft px-3 py-2">
        {isPage ? (
          <>
            <div className="flex min-w-0 flex-1 md:hidden">
              <ConversationPicker title={activeTitle} open={pickerOpen} onToggle={setPickerOpen}>{list(true)}</ConversationPicker>
            </div>
            <h2 className="hidden min-w-0 flex-1 truncate px-2 text-[14px] font-semibold text-ink md:block">{activeTitle}</h2>
            <span className="md:hidden">{newButton(true)}</span>
          </>
        ) : (
          <>
            <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-indigo text-white">
              <Icon className="h-[15px] w-[15px]">{sparkle}</Icon>
            </span>
            <ConversationPicker title={activeTitle} open={pickerOpen} onToggle={setPickerOpen}>{list(true)}</ConversationPicker>
            {newButton(true)}
            {onClose && (
              <button type="button" onClick={onClose} aria-label="Fermer l’assistant" className="icon-btn h-8 w-8 shrink-0 rounded-lg">
                <Icon><path d="M6 6l12 12M18 6 6 18" /></Icon>
              </button>
            )}
          </>
        )}
      </header>

      <div
        ref={scrollRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        }}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto text-[14px] leading-[1.6]"
      >
        {body}
      </div>

      {composer}

      {dragging && (
        <div className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-2xl border-2 border-dashed border-indigo bg-indigo-tint/80 text-sm font-semibold text-indigo-ink">
          Déposez vos fichiers ici
        </div>
      )}
    </div>
  );

  return (
    <div className={`flex min-h-0 min-w-0 flex-1 ${isPage ? "" : "flex-col bg-paper-warm"}`}>
      {confirmDialog}
      {isPage && (
        <aside aria-label="Historique de l’assistant" className="hidden w-[264px] shrink-0 flex-col gap-3 border-r border-line-soft bg-paper-warm p-3 md:flex">
          <div className="flex items-center gap-2.5 px-1 pt-1">
            <span aria-hidden="true" className="flex h-8 w-8 -rotate-6 items-center justify-center rounded-[10px] bg-ink text-neon">
              <Icon className="h-4 w-4">{sparkle}</Icon>
            </span>
            <h1 className="font-display text-[19px] font-bold tracking-[-0.02em] text-ink">Assistant</h1>
          </div>
          {newButton(false)}
          <AiSchedules
            onOpenConversation={(id) => {
              // A scheduled run may have created the conversation since the list was loaded.
              apiFetch(`/api/ai/conversations?documentId=${scope}`)
                .then((res) => (res.ok ? res.json() : null))
                .then((list: ConversationSummary[] | null) => {
                  if (list) setConversations(list);
                  select(id);
                })
                .catch(() => select(id));
            }}
          />
          {list()}
        </aside>
      )}
      {chat}
    </div>
  );
};
