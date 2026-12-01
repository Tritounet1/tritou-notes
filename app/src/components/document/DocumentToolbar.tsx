import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { CollabStatus } from "../../editor/collab";
import type { CollabPeer } from "../../hooks/useCollab";
import type { Document } from "../../hooks/useDocumentPersistence";
import { CollabPresence } from "../CollabPresence";
import { ExportMenu } from "../ExportMenu";

// The bar above a page: breadcrumb, then save state, visibility and the page's actions.

interface DocumentToolbarProps {
  document: Document;
  title: string;
  text: string;
  isPublic: boolean;
  saving: boolean;
  /** Real-time editing, when the page is in a live room. */
  collab: { peers: CollabPeer[]; status: CollabStatus } | null;
  canModify: boolean;
  canDelete: boolean;
  canUseAi: boolean;
  /** Open comment threads. */
  openComments: number;
  showComments: boolean;
  showAiChat: boolean;
  onTogglePublic: () => void;
  onMove: () => void;
  onToggleFavorite: () => void;
  onToggleComments: () => void;
  onOpenHistory: () => void;
  onDelete: () => void;
  onToggleAiChat: () => void;
}

/** Phones: the actions that do not fit, in a menu under "⋯". */
const MoreMenu = ({ items }: { items: { label: string; icon: string; run: () => void; tone?: string; badge?: number }[] }) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div ref={root} className="relative min-[840px]:hidden">
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label="Plus d’actions" className="icon-btn relative h-[34px] w-[34px] rounded-[9px] text-ink-2">
        <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
        {items.some((item) => item.badge) && <span aria-hidden="true" className="absolute top-1 right-1 h-2 w-2 rounded-full bg-coral" />}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-10 z-40 flex w-60 flex-col gap-0.5 rounded-[14px] bg-paper p-1.5 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          {items.map((item) => (
            <button key={item.label} type="button" role="menuitem" onClick={() => { setOpen(false); item.run(); }} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-[10px] px-3 text-left text-[15px] transition hover:bg-paper-soft ${item.tone ?? "text-ink"}`}>
              <svg aria-hidden="true" className="h-[18px] w-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d={item.icon} /></svg>
              <span className="flex-1">{item.label}</span>
              {item.badge ? <span className="rounded-full bg-coral px-1.5 text-[11px] font-bold text-white">{item.badge}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const DocumentToolbar = ({
  document, title, text, isPublic, saving, collab, canModify, canDelete, canUseAi, openComments, showComments, showAiChat,
  onTogglePublic, onMove, onToggleFavorite, onToggleComments, onOpenHistory, onDelete, onToggleAiChat,
}: DocumentToolbarProps) => {
  const navigate = useNavigate();
  return (
    <header className="flex flex-wrap items-center justify-between gap-2.5 py-2.5 pl-5 pr-4 max-[839px]:flex-nowrap max-[839px]:gap-1 max-[839px]:pl-4 max-[839px]:pr-2">
      <nav aria-label="Fil d’Ariane" className="flex min-w-0 items-center gap-1.5 text-sm text-muted max-[839px]:flex-1">
        <Link to="/dashboard" className="shrink-0 hover:text-ink max-[839px]:hidden">Pages</Link>
        <span aria-hidden="true" className="max-[839px]:hidden">/</span>
        {document.folders?.map((folder) => (
          <span key={`f${folder.id}`} className="flex min-w-0 items-center gap-1.5 max-[839px]:hidden">
            <span className="max-w-[140px] truncate">{folder.name}</span>
            <span aria-hidden="true">/</span>
          </span>
        ))}
        {document.ancestors?.map((ancestor) => (
          <span key={ancestor.id} className="flex min-w-0 items-center gap-1.5 max-[839px]:hidden">
            <Link to={`/document/${ancestor.id}`} className="max-w-[160px] truncate hover:text-ink">{ancestor.title || "Sans titre"}</Link>
            <span aria-hidden="true">/</span>
          </span>
        ))}
        <span className="truncate font-medium text-ink">{title || "Sans titre"}</span>
      </nav>
      <div className="flex flex-wrap items-center gap-1.5 text-[13px] max-[839px]:shrink-0 max-[839px]:flex-nowrap max-[839px]:gap-0.5">
        {collab && <span className="max-[839px]:hidden"><CollabPresence peers={collab.peers} status={collab.status} /></span>}
        <span role="status" className="flex items-center gap-1.5 px-2 text-muted max-[839px]:px-1.5 max-[839px]:[&>span:last-child]:sr-only">
          {collab?.status === "offline" ? (
            <><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-coral" /><span>Hors ligne · reconnexion…</span></>
          ) : saving ? (
            <><span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo" /><span>Enregistrement…</span></>
          ) : (
            <><svg aria-hidden="true" className="h-3.5 w-3.5 text-neon-dot" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5 9-10" /></svg><span>Enregistré</span></>
          )}
        </span>
        {(() => {
          const content = (
            <>
              <svg aria-hidden="true" className="h-[15px] w-[15px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
                {isPublic
                  ? <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>
                  : <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>}
              </svg>
              {isPublic ? "Public" : "Privé"}
            </>
          );
          const cls = `flex min-h-[34px] items-center gap-1.5 rounded-[9px] px-2.5 max-[839px]:hidden ${isPublic ? "bg-neon-tint text-neon-ink" : "text-ink-2"}`;
          return canModify
            ? <button type="button" onClick={onTogglePublic} title={isPublic ? "Rendre privé" : "Rendre public"} className={`${cls} cursor-pointer transition hover:bg-chip`}>{content}</button>
            : <span className={cls}>{content}</span>;
        })()}
        {canModify && (
          <button type="button" onClick={onMove} aria-label="Déplacer la page" title="Déplacer la page" className="icon-btn h-[34px] w-[34px] rounded-[9px] text-ink-2 max-[839px]:hidden">
            <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM10 13h6M13 10l3 3-3 3" /></svg>
          </button>
        )}
        <button
          type="button"
          onClick={onToggleFavorite}
          aria-pressed={Boolean(document.favorite)}
          aria-label={document.favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
          title={document.favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
          className={`icon-btn h-[34px] w-[34px] rounded-[9px] max-[839px]:hidden ${document.favorite ? "text-coral" : "text-ink-2"}`}
        >
          <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill={document.favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></svg>
        </button>
        <button
          type="button"
          onClick={onToggleComments}
          aria-pressed={showComments}
          aria-label={`Commentaires (${openComments} ouverts)`}
          title="Commentaires"
          className={`icon-btn relative h-[34px] w-[34px] rounded-[9px] max-[839px]:hidden ${showComments ? "bg-coral-tint text-coral-ink" : "text-ink-2"}`}
        >
          <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z" /></svg>
          {openComments > 0 && <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-[10px] font-bold text-white">{openComments}</span>}
        </button>
        <Link to={`/review?page=${document.id}`} aria-label="Réviser cette page (cartes)" title="Réviser cette page (cartes)" className="icon-btn h-[34px] w-[34px] rounded-[9px] text-ink-2 max-[839px]:hidden">
          <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 9h6M9 13h4" /></svg>
        </Link>
        <ExportMenu title={title} type={document.type} text={text} subPages={document.children ?? []} documentId={document.id} />
        <button type="button" onClick={onOpenHistory} aria-label="Historique des versions" title="Historique des versions" className="icon-btn h-[34px] w-[34px] rounded-[9px] text-ink-2 max-[839px]:hidden">
          <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>
        </button>
        {canDelete && (
          <button type="button" onClick={onDelete} aria-label="Supprimer le document" title="Supprimer le document" className="icon-btn h-[34px] w-[34px] rounded-[9px] text-ink-2 hover:bg-danger-tint hover:text-danger-ink max-[839px]:hidden">
            <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
          </button>
        )}
        {canUseAi && (
          <button
            type="button"
            onClick={onToggleAiChat}
            aria-pressed={showAiChat}
            aria-label="Assistant"
            className={`flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[9px] px-3 font-semibold transition max-[839px]:px-2.5 ${showAiChat ? "bg-indigo text-white hover:bg-indigo-ink" : "border border-line-strong bg-paper text-ink hover:bg-paper-soft"}`}
          >
            <svg aria-hidden="true" className="h-[15px] w-[15px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8z" /><path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z" /></svg>
            <span className="max-[839px]:hidden">Assistant</span>
          </button>
        )}
        <MoreMenu
          items={[
            ...(canModify ? [{ label: isPublic ? "Public · rendre privé" : "Privé · rendre public", icon: isPublic ? "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" : "M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4", run: onTogglePublic }] : []),
            { label: document.favorite ? "Retirer des favoris" : "Ajouter aux favoris", icon: "m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z", run: onToggleFavorite, tone: document.favorite ? "text-coral-ink" : undefined },
            { label: "Commentaires", icon: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z", run: onToggleComments, badge: openComments },
            ...(canModify ? [{ label: "Déplacer", icon: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM10 13h6M13 10l3 3-3 3", run: onMove }] : []),
            { label: "Réviser cette page", icon: "M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 9h6M9 13h4", run: () => navigate(`/review?page=${document.id}`) },
            { label: "Historique des versions", icon: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2", run: onOpenHistory },
            ...(canDelete ? [{ label: "Mettre à la corbeille", icon: "M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3", run: onDelete, tone: "text-danger-ink" }] : []),
          ]}
        />
      </div>
    </header>
  );
};
