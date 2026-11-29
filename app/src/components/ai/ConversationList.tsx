import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../api";

// The user's conversations, grouped by date, with search, rename and delete. Used as the
// sidebar of the Assistant page and inside the conversation picker of the page panel.

export interface ConversationSummary {
  id: number;
  title: string;
  documentId: number | null;
  updated_at: string;
}

const DAY = 24 * 60 * 60 * 1000;

const groupOf = (iso: string, now: Date) => {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const time = new Date(iso).getTime();
  if (time >= startOfToday) return "Aujourd’hui";
  if (time >= startOfToday - DAY) return "Hier";
  if (time >= startOfToday - 7 * DAY) return "7 derniers jours";
  if (time >= startOfToday - 30 * DAY) return "30 derniers jours";
  return "Plus ancien";
};

const timeOf = (iso: string, now: Date) => {
  const date = new Date(iso);
  return now.getTime() - date.getTime() < DAY && date.getDate() === now.getDate()
    ? date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
};

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const Icon = ({ d }: { d: string }) => (
  <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

interface ConversationListProps {
  conversations: ConversationSummary[];
  activeId: number | null;
  onSelect: (id: number) => void;
  onRename: (id: number, title: string) => void;
  onDelete: (id: number) => void;
  /** Focus the search field on mount (picker). */
  autoFocus?: boolean;
}

export const ConversationList = ({ conversations, activeId, onSelect, onRename, onDelete, autoFocus }: ConversationListProps) => {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ id: number; title: string } | null>(null);
  // Conversations whose messages contain the query (searched by the API, titles here).
  const [found, setFound] = useState<{ q: string; matches: { id: number; excerpt: string }[] }>({ q: "", matches: [] });
  // Results are only shown for the query they answer (an older answer is ignored).
  const contentMatches = found.q === query.trim() ? found.matches : [];

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiFetch(`/api/ai/conversations/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : []))
        .then((matches) => setFound({ q, matches }))
        .catch(() => {});
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const groups = useMemo(() => {
    const now = new Date();
    const q = fold(query.trim());
    const result: { label: string; items: (ConversationSummary & { time: string })[] }[] = [];
    for (const conversation of conversations) {
      if (q && !fold(conversation.title).includes(q)) continue;
      const label = groupOf(conversation.updated_at, now);
      let group = result.find((item) => item.label === label);
      if (!group) result.push((group = { label, items: [] }));
      group.items.push({ ...conversation, time: timeOf(conversation.updated_at, now) });
    }
    return result;
  }, [conversations, query]);

  const shownIds = new Set(groups.flatMap((group) => group.items.map((item) => item.id)));
  const inMessages = contentMatches
    .filter((match) => !shownIds.has(match.id))
    .map((match) => ({ conversation: conversations.find((c) => c.id === match.id), excerpt: match.excerpt }))
    .filter((match): match is { conversation: ConversationSummary; excerpt: string } => Boolean(match.conversation));

  const commitRename = () => {
    if (editing && editing.title.trim()) onRename(editing.id, editing.title.trim());
    setEditing(null);
  };

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {conversations.length > 0 && (
        <label className="relative flex items-center">
          <span className="sr-only">Rechercher une conversation</span>
          <svg aria-hidden="true" className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            type="search"
            value={query}
            autoFocus={autoFocus}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Rechercher…"
            className="h-8 w-full rounded-lg border border-line bg-paper pl-8 pr-2 text-[13px] text-ink outline-none placeholder:text-muted/70 focus:border-indigo"
          />
        </label>
      )}
      <nav aria-label="Conversations" className="-mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto px-1 pb-1">
        {conversations.length === 0 && <p className="px-2 py-3 text-[13px] text-muted">Aucune conversation pour l’instant.</p>}
        {conversations.length > 0 && groups.length === 0 && !inMessages.length && <p className="px-2 py-3 text-[13px] text-muted">Aucun résultat.</p>}
        {groups.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            <p className="eyebrow px-2 pb-0.5">{group.label}</p>
            {group.items.map((conversation) =>
              editing?.id === conversation.id ? (
                <input
                  key={conversation.id}
                  autoFocus
                  value={editing.title}
                  aria-label="Nouveau titre"
                  onChange={(event) => setEditing({ id: conversation.id, title: event.target.value })}
                  onBlur={commitRename}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitRename();
                    if (event.key === "Escape") setEditing(null);
                  }}
                  className="h-9 rounded-lg border border-indigo bg-paper px-2 text-[13px] text-ink outline-none"
                />
              ) : (
                <div
                  key={conversation.id}
                  className={`group relative flex items-center rounded-lg transition ${conversation.id === activeId ? "bg-chip" : "hover:bg-paper-soft"}`}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(conversation.id)}
                    aria-current={conversation.id === activeId ? "true" : undefined}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 py-2 text-left"
                  >
                    <span className={`min-w-0 flex-1 truncate text-[13px] ${conversation.id === activeId ? "font-semibold text-ink" : "text-ink-2"}`}>{conversation.title}</span>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted group-hover:opacity-0 group-focus-within:opacity-0">{conversation.time}</span>
                  </button>
                  <span className="absolute right-1 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                    <button
                      type="button"
                      onClick={() => setEditing({ id: conversation.id, title: conversation.title })}
                      aria-label={`Renommer « ${conversation.title} »`}
                      title="Renommer"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-line-strong hover:text-ink"
                    >
                      <Icon d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(conversation.id)}
                      aria-label={`Supprimer « ${conversation.title} »`}
                      title="Supprimer"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-danger-tint hover:text-danger-ink"
                    >
                      <Icon d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
                    </button>
                  </span>
                </div>
              ),
            )}
          </div>
        ))}
        {inMessages.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <p className="eyebrow px-2 pb-0.5">Dans les messages</p>
            {inMessages.map(({ conversation, excerpt }) => (
              <button
                key={conversation.id}
                type="button"
                onClick={() => onSelect(conversation.id)}
                className={`flex cursor-pointer flex-col gap-0.5 rounded-lg px-2 py-2 text-left transition ${conversation.id === activeId ? "bg-chip" : "hover:bg-paper-soft"}`}
              >
                <span className="truncate text-[13px] font-medium text-ink-2">{conversation.title}</span>
                <span className="line-clamp-2 text-[12px] text-muted">{excerpt}</span>
              </button>
            ))}
          </div>
        )}
      </nav>
    </div>
  );
};
