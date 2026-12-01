import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiFetch } from "./api";
import { useAuth } from "./hooks/useAuth";
import { usePageTitle } from "./hooks/usePageTitle";
import { notifyFlashcardsChanged } from "./utils/flashcards";

// Revision: cards (question → answer) scheduled with spaced repetition. Without ?page, the decks
// of every page and a session over all due cards; with ?page=ID, that page's cards (review,
// add, edit, generate with the AI).

type Grade = "again" | "hard" | "good" | "easy";

interface Card {
  id: number;
  documentId: number;
  question: string;
  answer: string;
  due: string;
  reps: number;
  next: Record<Grade, string>;
  document?: { title: string; icon: string | null };
}

interface Deck {
  documentId: number;
  title: string;
  icon: string | null;
  total: number;
  due: number;
}

const GRADES: { grade: Grade; label: string; tone: string; key: string }[] = [
  { grade: "again", label: "Encore", tone: "bg-danger-tint text-danger-ink", key: "1" },
  { grade: "hard", label: "Difficile", tone: "bg-coral-tint text-coral-ink", key: "2" },
  { grade: "good", label: "Bien", tone: "bg-neon-tint text-neon-ink", key: "3" },
  { grade: "easy", label: "Facile", tone: "bg-indigo-tint text-indigo-ink", key: "4" },
];

const errorOf = async (res: Response) => (await res.json().catch(() => null))?.message ?? "Une erreur est survenue.";

/** One review session: the due cards, one at a time. */
const Session = ({ cards, onDone }: { cards: Card[]; onDone: () => void }) => {
  const [queue, setQueue] = useState(cards);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState("");
  const card = queue[0];

  const answer = useCallback(
    async (grade: Grade) => {
      if (!card) return;
      setError("");
      const res = await apiFetch(`/api/flashcards/${card.id}/review`, { method: "POST", body: JSON.stringify({ grade }) }).catch(() => null);
      if (!res?.ok) return setError(res ? await errorOf(res) : "Réseau indisponible.");
      setShown(false);
      setDone((n) => n + 1);
      // "Encore": the card comes back at the end of this session.
      setQueue((list) => (grade === "again" ? [...list.slice(1), list[0]] : list.slice(1)));
      notifyFlashcardsChanged();
    },
    [card],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement).closest("input, textarea")) return;
      if (event.key === " " && !shown) {
        event.preventDefault();
        setShown(true);
      } else if (shown) {
        const grade = GRADES.find((item) => item.key === event.key);
        if (grade) void answer(grade.grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, answer]);

  if (!card)
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-paper-soft px-6 py-12 text-center">
        <span aria-hidden="true" className="text-4xl">🎉</span>
        <p className="font-display text-xl font-bold text-ink">Séance terminée</p>
        <p className="text-sm text-muted">{done} réponse{done > 1 ? "s" : ""}. Les cartes reviendront quand il faudra les revoir.</p>
        <button type="button" onClick={onDone} className="btn-primary">Retour aux paquets</button>
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="font-mono">{done} fait{done > 1 ? "s" : ""} · {queue.length} restante{queue.length > 1 ? "s" : ""}</span>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-chip">
          <div className="h-full rounded-full bg-neon-dot transition-all" style={{ width: `${(done / Math.max(1, done + queue.length)) * 100}%` }} />
        </div>
        <button type="button" onClick={onDone} className="cursor-pointer hover:text-ink">Arrêter</button>
      </div>
      <article className="flex min-h-[300px] flex-col gap-5 rounded-2xl border border-line bg-paper p-6 shadow-[0_12px_32px_-18px_rgba(28,27,25,0.25)] sm:p-8">
        {card.document && (
          <Link to={`/document/${card.documentId}`} className="self-start text-xs text-muted hover:text-ink">
            {card.document.icon ? `${card.document.icon} ` : ""}{card.document.title || "Sans titre"}
          </Link>
        )}
        <p className="whitespace-pre-wrap font-display text-[22px] font-bold leading-snug text-ink sm:text-2xl">{card.question}</p>
        {shown ? (
          <p className="whitespace-pre-wrap border-t border-line-soft pt-5 text-[16px] leading-relaxed text-ink-2">{card.answer}</p>
        ) : (
          <button type="button" onClick={() => setShown(true)} className="btn-secondary mt-auto self-center">
            Afficher la réponse <kbd className="ml-1 hidden font-mono text-[11px] text-muted sm:inline">espace</kbd>
          </button>
        )}
      </article>
      {shown && (
        <div className="grid grid-cols-4 gap-2">
          {GRADES.map((item) => (
            <button key={item.grade} type="button" onClick={() => void answer(item.grade)} className={`flex cursor-pointer flex-col items-center gap-0.5 rounded-xl px-2 py-2.5 text-sm font-semibold transition hover:brightness-95 ${item.tone}`}>
              {item.label}
              <span className="font-mono text-[11px] font-normal opacity-80">{card.next[item.grade]}</span>
            </button>
          ))}
        </div>
      )}
      {shown && <p className="hidden text-center text-xs text-muted sm:block">Touches 1 à 4 pour répondre.</p>}
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
    </div>
  );
};

/** One page's cards: list, add, edit, delete, generate with the AI. */
const DeckEditor = ({ documentId, cards, onChange }: { documentId: number; cards: Card[]; onChange: () => void }) => {
  const { hasPermission } = useAuth();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (task: () => Promise<Response | null>, success?: (data: { created?: number; skipped?: number }) => string) => {
    setBusy(true);
    setMessage(null);
    const res = await task().catch(() => null);
    setBusy(false);
    if (!res?.ok) return setMessage({ ok: false, text: res ? await errorOf(res) : "Réseau indisponible." });
    const data = await res.json().catch(() => ({}));
    if (success) setMessage({ ok: true, text: success(data) });
    notifyFlashcardsChanged();
    onChange();
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="section-title mr-auto">Cartes <span className="font-mono text-sm font-normal text-muted">{cards.length}</span></h2>
        {hasPermission("useAiChatBot") && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(
                () => apiFetch("/api/flashcards/generate", { method: "POST", body: JSON.stringify({ documentId }) }),
                (data) => (data.created ? `${data.created} carte${(data.created ?? 0) > 1 ? "s" : ""} créée${(data.created ?? 0) > 1 ? "s" : ""}${data.skipped ? ` (${data.skipped} déjà là)` : ""}.` : "Aucune nouvelle carte : elles existent déjà."),
              )
            }
            className="btn-secondary"
          >
            {busy ? "L’IA écrit les cartes…" : "✨ Générer avec l’IA"}
          </button>
        )}
      </div>
      {message && <p role={message.ok ? "status" : "alert"} className={`rounded-xl px-3 py-2 text-sm ${message.ok ? "bg-neon-tint text-neon-ink" : "bg-danger-tint text-danger-ink"}`}>{message.text}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!question.trim() || !answer.trim()) return;
          void run(async () => {
            const res = await apiFetch("/api/flashcards", { method: "POST", body: JSON.stringify({ documentId, question, answer }) });
            if (res.ok) {
              setQuestion("");
              setAnswer("");
            }
            return res;
          });
        }}
        className="grid gap-2 rounded-2xl border border-dashed border-line-strong p-3 sm:grid-cols-[1fr_1fr_auto]"
      >
        <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Question" aria-label="Question" className="input" />
        <input value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="Réponse" aria-label="Réponse" className="input" />
        <button type="submit" disabled={busy || !question.trim() || !answer.trim()} className="btn-primary">Ajouter</button>
      </form>
      <ul className="flex flex-col divide-y divide-line-soft rounded-2xl border border-line">
        {cards.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">Aucune carte pour l’instant.</li>}
        {cards.map((card) =>
          editing === card.id ? (
            <li key={card.id}>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void run(() => apiFetch(`/api/flashcards/${card.id}`, { method: "PATCH", body: JSON.stringify({ question: form.get("question"), answer: form.get("answer") }) })).then(() => setEditing(null));
                }}
                className="flex flex-col gap-2 p-3"
              >
                <textarea name="question" defaultValue={card.question} aria-label="Question" className="input min-h-16 py-2" />
                <textarea name="answer" defaultValue={card.answer} aria-label="Réponse" className="input min-h-20 py-2" />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditing(null)} className="btn-secondary min-h-9">Annuler</button>
                  <button type="submit" className="btn-primary min-h-9">Enregistrer</button>
                </div>
              </form>
            </li>
          ) : (
            <li key={card.id} className="group flex items-start gap-3 px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm font-semibold text-ink">{card.question}</span>
                <span className="text-sm text-ink-2">{card.answer}</span>
                <span className="font-mono text-[11px] text-muted">
                  {new Date(card.due) <= new Date() ? "à revoir maintenant" : `prochaine révision : ${new Date(card.due).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}`}
                </span>
              </div>
              <span className="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                <button type="button" onClick={() => setEditing(card.id)} className="icon-btn h-8 w-8" aria-label="Modifier la carte">✎</button>
                <button type="button" onClick={() => void run(() => apiFetch(`/api/flashcards/${card.id}`, { method: "DELETE" }))} className="icon-btn h-8 w-8 hover:text-danger-ink" aria-label="Supprimer la carte">×</button>
              </span>
            </li>
          ),
        )}
      </ul>
    </section>
  );
};

export const ReviewPage = () => {
  const [params, setParams] = useSearchParams();
  const pageId = Number(params.get("page")) || null;
  const [decks, setDecks] = useState<Deck[] | null>(null);
  const [pageCards, setPageCards] = useState<Card[]>([]);
  const [pageInfo, setPageInfo] = useState<{ title: string; icon: string | null } | null>(null);
  const [session, setSession] = useState<Card[] | null>(null);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  usePageTitle(pageInfo ? pageInfo.title || "Sans titre" : pageId ? undefined : "Réviser", ...(pageId ? ["Réviser"] : []));

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        if (pageId) {
          const [cards, page] = await Promise.all([
            apiFetch(`/api/flashcards?documentId=${pageId}`).then((res) => (res.ok ? res.json() : Promise.reject(new Error()))),
            apiFetch(`/api/documents/${pageId}`).then((res) => (res.ok ? res.json() : null)),
          ]);
          if (!alive) return;
          setPageCards(cards.cards);
          setPageInfo(page ? { title: page.title, icon: page.icon } : { title: "Page introuvable", icon: null });
        } else {
          const data = await apiFetch("/api/flashcards").then((res) => (res.ok ? res.json() : Promise.reject(new Error())));
          if (alive) setDecks(data.decks);
        }
      } catch {
        if (alive) setError("Les cartes n’ont pas pu être chargées.");
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [pageId, reload]);

  const start = async (documentId?: number) => {
    const res = await apiFetch(`/api/flashcards/review${documentId ? `?documentId=${documentId}` : ""}`).catch(() => null);
    if (!res?.ok) return setError("Les cartes à revoir n’ont pas pu être chargées.");
    const data = await res.json();
    if (!data.cards.length) return setError("Rien à revoir pour l’instant : revenez plus tard.");
    setError("");
    setSession(data.cards);
  };

  const dueHere = pageCards.filter((card) => new Date(card.due) <= new Date()).length;
  const totalDue = (decks ?? []).reduce((sum, deck) => sum + deck.due, 0);

  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-6 px-5 pt-6 pb-16 sm:px-10 sm:pt-10">
      <header className="flex flex-col gap-2">
        {pageId && (
          <button type="button" onClick={() => { setParams({}); setSession(null); setPageInfo(null); }} className="cursor-pointer self-start text-sm text-muted hover:text-ink">‹ Tous les paquets</button>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <h1 className="page-title mr-auto">{pageId ? <>{pageInfo?.icon ? `${pageInfo.icon} ` : ""}{pageInfo?.title || "…"}</> : "Réviser"}</h1>
          {!session && (pageId ? dueHere > 0 : totalDue > 0) && (
            <button type="button" onClick={() => void start(pageId ?? undefined)} className="btn-primary">
              Réviser {pageId ? dueHere : totalDue} carte{(pageId ? dueHere : totalDue) > 1 ? "s" : ""}
            </button>
          )}
        </div>
        <p className="text-[15px] text-ink-2">
          {pageId ? (
            <>Cartes de révision de cette page. <Link to={`/document/${pageId}`} className="text-indigo-ink hover:underline">Ouvrir la page</Link></>
          ) : (
            "Des questions tirées de vos pages, qui reviennent juste avant d’être oubliées (répétition espacée)."
          )}
        </p>
      </header>

      {error && <p role="alert" className="rounded-xl bg-danger-tint px-4 py-3 text-sm text-danger-ink">{error}</p>}

      {session ? (
        <Session cards={session} onDone={() => { setSession(null); setReload((n) => n + 1); }} />
      ) : pageId ? (
        <DeckEditor documentId={pageId} cards={pageCards} onChange={() => setReload((n) => n + 1)} />
      ) : decks === null ? (
        <p className="py-12 text-center text-muted">Chargement…</p>
      ) : decks.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line-strong px-6 py-12 text-center">
          <p className="font-display text-lg font-semibold text-ink">Aucune carte pour l’instant</p>
          <p className="max-w-md text-sm text-muted">Ouvrez une page de cours ou de notes, puis « Réviser cette page » (menu de la page) : l’IA peut en tirer des cartes, ou ajoutez les vôtres.</p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-line-soft rounded-2xl border border-line">
          {decks.map((deck) => (
            <li key={deck.documentId} className="flex items-center gap-3 px-4 py-3">
              <Link to={`/review?page=${deck.documentId}`} className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-ink">{deck.icon ? `${deck.icon} ` : ""}{deck.title || "Sans titre"}</span>
                <span className="text-xs text-muted">{deck.total} carte{deck.total > 1 ? "s" : ""}</span>
              </Link>
              {deck.due > 0 ? (
                <button type="button" onClick={() => void start(deck.documentId)} className="pill cursor-pointer bg-coral-tint text-coral-ink hover:brightness-95">{deck.due} à revoir</button>
              ) : (
                <span className="pill bg-neon-tint text-neon-ink">à jour</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
