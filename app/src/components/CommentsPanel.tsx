import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { useAuth } from "../hooks/useAuth";

// Comment threads of a page: on a quoted passage or on the whole page, with replies, @mentions
// (the people named are notified) and resolution.

export interface CommentThread {
  id: number;
  body: string;
  quote: string | null;
  resolved_at: string | null;
  created_at: string;
  author: { id: number; username: string } | null;
  replies: { id: number; body: string; created_at: string; author: { id: number; username: string } | null }[];
}

interface CommentsPanelProps {
  documentId: number;
  threads: CommentThread[];
  onChange: () => void;
  /** A passage to comment (from the editor's selection), or null. */
  draftQuote: string | null;
  onDraftDone: () => void;
  active: number | null;
  onActivate: (id: number | null) => void;
  /** Whether a thread's passage is still in the page. */
  isAnchored: (quote: string) => boolean;
  onClose: () => void;
}

const when = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

let people: Promise<{ id: number; username: string }[]> | null = null;
const loadPeople = (): Promise<{ id: number; username: string }[]> =>
  (people ??= apiFetch("/api/comments/people")
    .then((res) => (res.ok ? res.json() : []))
    .catch(() => {
      people = null;
      return [];
    }));

/** Text with @mentions in bold. */
const Body = ({ text }: { text: string }) => (
  <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink">
    {text.split(/((?:^|(?<=\s))@[\w.-]{2,40})/g).map((part, index) => (part.startsWith("@") ? <b key={index} className="font-semibold text-indigo">{part}</b> : part))}
  </p>
);

/** A comment box; "@" suggests people to mention. */
const Composer = ({ placeholder, onSubmit, autoFocus, onCancel }: { placeholder: string; onSubmit: (body: string) => Promise<boolean>; autoFocus?: boolean; onCancel?: () => void }) => {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<{ id: number; username: string }[]>([]);
  const field = useRef<HTMLTextAreaElement>(null);

  const onInput = async (next: string, caret: number) => {
    setValue(next);
    const typed = /(?:^|\s)@([\w.-]*)$/.exec(next.slice(0, caret));
    if (!typed) return setSuggestions([]);
    const list = await loadPeople();
    setSuggestions(list.filter((person) => person.username.toLowerCase().startsWith(typed[1].toLowerCase())).slice(0, 5));
  };

  const mention = (username: string) => {
    const caret = field.current?.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@([\w.-]*)$/, `@${username} `);
    setValue(before + value.slice(caret));
    setSuggestions([]);
    field.current?.focus();
  };

  const submit = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    if (await onSubmit(value)) setValue("");
    setBusy(false);
  };

  return (
    <div className="relative flex flex-col gap-1.5">
      <textarea
        ref={field}
        autoFocus={autoFocus}
        value={value}
        rows={2}
        onChange={(event) => void onInput(event.target.value, event.target.selectionStart)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          } else if (event.key === "Escape" && onCancel) onCancel();
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="input min-h-[64px] resize-y py-2 text-[13px]"
      />
      {suggestions.length > 0 && (
        <ul role="listbox" aria-label="Personnes à mentionner" className="absolute top-full left-0 z-30 mt-1 w-52 rounded-xl bg-paper p-1 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          {suggestions.map((person) => (
            <li key={person.id}>
              <button type="button" role="option" aria-selected={false} onMouseDown={(event) => event.preventDefault()} onClick={() => mention(person.username)} className="w-full cursor-pointer rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-paper-soft">
                @{person.username}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted">@ pour mentionner · ⌘/Ctrl+Entrée</span>
        <div className="flex gap-1.5">
          {onCancel && <button type="button" onClick={onCancel} className="btn-secondary min-h-8 px-2.5 text-xs">Annuler</button>}
          <button type="button" disabled={busy || !value.trim()} onClick={() => void submit()} className="btn-primary min-h-8 px-3 text-xs">Envoyer</button>
        </div>
      </div>
    </div>
  );
};

export const CommentsPanel = ({ documentId, threads, onChange, draftQuote, onDraftDone, active, onActivate, isAnchored, onClose }: CommentsPanelProps) => {
  const { user, isAdmin } = useAuth();
  const [showResolved, setShowResolved] = useState(false);
  const [error, setError] = useState("");
  const activeRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);

  const send = async (url: string, init: RequestInit, failure: string) => {
    setError("");
    const res = await apiFetch(url, init).catch(() => null);
    if (!res?.ok) {
      setError((await res?.json().catch(() => null))?.message ?? failure);
      return false;
    }
    onChange();
    return true;
  };

  const open = threads.filter((thread) => !thread.resolved_at);
  const resolved = threads.filter((thread) => thread.resolved_at);
  const mine = (author: { id: number } | null) => author !== null && String(author.id) === String(user?.id);

  const renderThread = (thread: CommentThread) => {
    const anchored = !thread.quote || isAnchored(thread.quote);
    return (
      <li
        key={thread.id}
        ref={thread.id === active ? activeRef : undefined}
        onClick={() => onActivate(thread.id)}
        className={`flex flex-col gap-2.5 rounded-2xl border bg-paper p-3.5 transition ${thread.id === active ? "border-coral shadow-[0_0_0_3px_var(--color-coral-tint)]" : "border-line"} ${thread.resolved_at ? "opacity-70" : ""}`}
      >
        {thread.quote ? (
          <blockquote className={`line-clamp-3 border-l-[3px] pl-2.5 text-xs ${anchored ? "border-coral text-ink-2" : "border-stone text-muted"}`}>
            {thread.quote}
            {!anchored && <span className="mt-0.5 block text-[11px] italic">Passage modifié depuis</span>}
          </blockquote>
        ) : (
          <span className="text-[11px] font-medium text-muted">Sur toute la page</span>
        )}
        {[thread, ...thread.replies].map((comment) => (
          <div key={comment.id} className="group flex flex-col gap-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs">
                <b className="font-semibold text-ink">{comment.author?.username ?? "Ancien compte"}</b> <span className="text-muted">· {when(comment.created_at)}</span>
              </span>
              {(mine(comment.author) || isAdmin) && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    void send(`/api/comments/${comment.id}`, { method: "DELETE" }, "Le commentaire n’a pas pu être supprimé.");
                  }}
                  aria-label="Supprimer le commentaire"
                  className="cursor-pointer text-[11px] text-muted opacity-0 transition group-hover:opacity-100 hover:text-danger-ink"
                >
                  Supprimer
                </button>
              )}
            </div>
            <Body text={comment.body} />
          </div>
        ))}
        {thread.id === active && (
          <div className="flex flex-col gap-2 border-t border-line-soft pt-2.5" onClick={(event) => event.stopPropagation()}>
            <Composer placeholder="Répondre…" onSubmit={(body) => send("/api/comments", { method: "POST", body: JSON.stringify({ parentId: thread.id, body }) }, "La réponse n’a pas pu être envoyée.")} />
          </div>
        )}
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            void send(`/api/comments/${thread.id}`, { method: "PUT", body: JSON.stringify({ resolved: !thread.resolved_at }) }, "Le fil n’a pas pu être mis à jour.");
          }}
          className="cursor-pointer self-start rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-chip hover:text-ink"
        >
          {thread.resolved_at ? "Rouvrir" : "✓ Résoudre"}
        </button>
      </li>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
        <h2 className="font-display text-[17px] font-bold text-ink">Commentaires</h2>
        <button type="button" onClick={onClose} aria-label="Fermer les commentaires" className="icon-btn h-8 w-8">
          <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {error && <p role="alert" className="rounded-xl bg-danger-tint px-3 py-2 text-xs text-danger-ink">{error}</p>}
        <div className="flex flex-col gap-2 rounded-2xl border border-dashed border-line-strong p-3">
          {draftQuote && <blockquote className="line-clamp-3 border-l-[3px] border-coral pl-2.5 text-xs text-ink-2">{draftQuote}</blockquote>}
          <Composer
            key={draftQuote ?? "page"}
            autoFocus={Boolean(draftQuote)}
            placeholder={draftQuote ? "Commenter ce passage…" : "Commenter la page… (sélectionnez un passage pour le citer)"}
            onCancel={draftQuote ? onDraftDone : undefined}
            onSubmit={async (body) => {
              const ok = await send("/api/comments", { method: "POST", body: JSON.stringify({ documentId, body, quote: draftQuote }) }, "Le commentaire n’a pas pu être envoyé.");
              if (ok) onDraftDone();
              return ok;
            }}
          />
        </div>
        {open.length === 0 && !draftQuote && <p className="py-4 text-center text-sm text-muted">Aucune discussion ouverte.</p>}
        <ul className="flex flex-col gap-3">{open.map(renderThread)}</ul>
        {resolved.length > 0 && (
          <>
            <button type="button" onClick={() => setShowResolved(!showResolved)} aria-expanded={showResolved} className="cursor-pointer self-start rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-chip hover:text-ink">
              {showResolved ? "Masquer" : "Afficher"} les fils résolus ({resolved.length})
            </button>
            {showResolved && <ul className="flex flex-col gap-3">{resolved.map(renderThread)}</ul>}
          </>
        )}
      </div>
    </div>
  );
};
