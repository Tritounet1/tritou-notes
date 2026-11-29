import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { apiFetch } from "./api";
import { HistoryDialog } from "./components/HistoryDialog";
import { MovePageModal, type PageLocation } from "./components/MovePageModal";
import { SpreadsheetEditor } from "./components/SpreadsheetEditor";
import { SubPageBlock, type SubPage } from "./components/SubPageBlock";
import { TodoEditor } from "./components/TodoEditor";
import { DatabaseEditor } from "./components/DatabaseEditor";
import type { TextDocumentEditorHandle } from "./editor/TextDocumentEditor";
import { useAuth } from "./hooks/useAuth";
import { useConfirm } from "./hooks/useConfirm";
import { useDocumentPersistence } from "./hooks/useDocumentPersistence";
import { docTypeStyles } from "./utils/docTypes";
import { coverStyle } from "./utils/covers";
import { CoverPicker, IconPicker } from "./components/PageAppearance";
import { ExportMenu } from "./components/ExportMenu";
import { TemplatePicker } from "./components/TemplatePicker";
import { CommentsPanel, type CommentThread } from "./components/CommentsPanel";
import { CollabPresence } from "./components/CollabPresence";
import { userColor } from "./editor/collab";
import { useCollab } from "./hooks/useCollab";
import { setFavorite } from "./hooks/useShortcuts";
import { TextDocumentEditor } from "./editor/lazyEditor";
import { notifyDocumentsChanged } from "./utils/documentEvents";

const docTypeIcons = {
  TEXT: <><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></>,
  EXCEL: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 4v16" /></>,
  TODO: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="m8 12 3 3 5-6" /></>,
  DATABASE: <><path d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z" /><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
};

const NO_SUB_PAGES: SubPage[] = [];

// The rich text editor (TipTap) is only loaded for text pages; the assistant when its panel opens.
const AiChat = lazy(() => import("./components/AiChat").then((module) => ({ default: module.AiChat })));
// Most pages are text pages: the editor downloads while the page itself is being fetched.
void TextDocumentEditor.preload().catch(() => {});

export const DocumentPage = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [confirm, confirmDialog] = useConfirm();
  const { isAuthenticated, hasPermission, user } = useAuth();
  const {
    document, setDocument, title, setTitle, text, setText, isPublic,
    loading, error, saving, loadedVersion, conflict, actionError, setActionError,
    saveDocument, debouncedSave, saveAppearance, flushSave,
    handleTogglePublic, handleExternalChange, reloadSavedVersion, keepMyVersion,
    setCollabActive, setSavedVersion,
  } = useDocumentPersistence(id);
  // Real-time editing of text pages, for those who can edit them.
  const collabId = document?.type === "TEXT" && isAuthenticated && hasPermission("modifyDocument") && !conflict ? document.id : null;
  const collab = useCollab(collabId, loadedVersion, {
    user: { name: user?.username ?? "Quelqu’un", color: userColor(user?.id ?? 0) },
    onSaved: setSavedVersion,
    onSaveFailed: () => setActionError({ message: "L’enregistrement de la page a échoué. Vos modifications sont gardées dans la session en direct.", retrySave: false }),
    onReload: reloadSavedVersion,
  });
  const collabLive = collab.mode === "seed" || collab.mode === "ready";
  useEffect(() => {
    setCollabActive(collabLive);
  }, [collabLive, setCollabActive]);
  const editorRef = useRef<TextDocumentEditorHandle>(null);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showAiChat, setShowAiChat] = useState(false);
  // Comment threads (signed-in readers): the panel, the passage being commented, the open thread.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedComment = Number(searchParams.get("comment")) || null;
  const [showComments, setShowComments] = useState(Boolean(linkedComment));
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const [draftQuote, setDraftQuote] = useState<string | null>(null);
  const [activeComment, setActiveComment] = useState<number | null>(linkedComment);
  const documentLoaded = document?.id ?? null;
  const loadComments = useCallback(() => {
    if (!isAuthenticated || documentLoaded === null) return;
    apiFetch(`/api/comments?documentId=${documentLoaded}`)
      .then((res) => (res.ok ? res.json() : []))
      .then(setThreads)
      .catch(() => undefined);
  }, [isAuthenticated, documentLoaded]);
  useEffect(() => {
    loadComments();
  }, [loadComments]);
  // Opened from a notification (?comment=id): the panel shows that thread.
  useEffect(() => {
    if (!linkedComment) return;
    setShowComments(true);
    setShowAiChat(false);
    setActiveComment(linkedComment);
    setSearchParams((params) => {
      params.delete("comment");
      return params;
    }, { replace: true });
  }, [linkedComment, setSearchParams]);
  const openComments = (quote: string | null, threadId: number | null = null) => {
    setShowComments(true);
    setShowAiChat(false);
    setDraftQuote(quote);
    setActiveComment(threadId);
  };
  const plainText = text.replace(/[*_`~]/g, "");
  const isAnchored = (quote: string) => plainText.includes(quote.split("\n").map((line) => line.trim()).find(Boolean) ?? quote);
  const openThreads = threads.filter((thread) => !thread.resolved_at);

  const handleOpenHistory = () => {
    // Pending edits are saved first: the versions and "now" are then what is stored.
    flushSave();
    setShowHistory(true);
  };

  const handleTitleChange = (newTitle: string) => {
    setTitle(newTitle);
    debouncedSave(newTitle, text, isPublic);
  };

  const handleTextChange = (newText: string, remote = false) => {
    setText(newText);
    if (collabLive && collab.connection) {
      // Saved by the room (only our own edits are sent).
      if (!remote) collab.connection.save(newText);
      return;
    }
    if (!remote) debouncedSave(title, newText, isPublic);
  };

  /** Creates a sub-page of this one (the editor inserts its block and opens it). */
  const createChildPage = async (): Promise<number | null> => {
    if (!document) return null;
    try {
      const response = await apiFetch("/api/documents", {
        method: "POST",
        body: JSON.stringify({ title: "Sans titre", type: "TEXT", parentId: document.id }),
      });
      if (!response.ok) throw new Error("Impossible de créer la sous-page");
      const child = await response.json();
      notifyDocumentsChanged();
      return child.id;
    } catch (err) {
      setActionError({ message: err instanceof Error ? err.message : "Impossible de créer la sous-page", retrySave: false });
      return null;
    }
  };

  const handleMoved = (location: PageLocation) => {
    setDocument((previous) => (previous ? { ...previous, ...location } : previous));
    setShowMoveModal(false);
    notifyDocumentsChanged();
  };

  const handleDelete = async () => {
    const subPages = document?.children?.length ?? 0;
    const ok = await confirm({
      title: subPages ? "Mettre la page et ses sous-pages à la corbeille ?" : "Mettre cette page à la corbeille ?",
      message: subPages ? (
        <>
          « {title || "Sans titre"} » et ses {subPages} sous-page{subPages > 1 ? "s" : ""} (avec leurs propres sous-pages) iront dans la corbeille. Vous pourrez les restaurer pendant 30 jours.
        </>
      ) : (
        <>« {title || "Sans titre"} » ira dans la corbeille. Vous pourrez la restaurer pendant 30 jours.</>
      ),
    });
    if (!ok) return;

    try {
      const response = await apiFetch(`/api/documents/${id}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error("Erreur lors de la suppression");
      }
      notifyDocumentsChanged();
      navigate(document?.parentId ? `/document/${document.parentId}` : "/dashboard");
    } catch (err) {
      setActionError({ message: err instanceof Error ? err.message : "Erreur lors de la suppression", retrySave: false });
    }
  };

  if (loading) {
    return <p className="py-24 text-center text-muted">Chargement…</p>;
  }

  if (error || !document) {
    return <p className="py-24 text-center text-danger-ink">{error || "Document non trouvé"}</p>;
  }

  const typeStyle = docTypeStyles[document.type];
  const canModify = isAuthenticated && hasPermission("modifyDocument");
  const canUseAi = isAuthenticated && hasPermission("useAiChatBot");
  const subPages = document.children ?? NO_SUB_PAGES;


  const sparkle = <path d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8z" />;

  return (
    <div className={`flex flex-wrap items-stretch xl:h-[calc(100vh-20px)] ${isAuthenticated ? "" : "paper m-2.5 min-h-[calc(100vh-20px)] overflow-hidden"}`}>
      {confirmDialog}
      {showMoveModal && (
        <MovePageModal documentId={document.id} currentParentId={document.parentId} currentFolderId={document.folderId} onMoved={handleMoved} onClose={() => setShowMoveModal(false)} />
      )}
      <div className="print-area min-w-0 flex-[999_1_540px] xl:h-full xl:overflow-y-auto">
        {isAuthenticated ? (
          <header className="flex flex-wrap items-center justify-between gap-2.5 py-2.5 pl-5 pr-4">
            <nav aria-label="Fil d’Ariane" className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
              <Link to="/dashboard" className="shrink-0 hover:text-ink">Pages</Link>
              <span aria-hidden="true">/</span>
              {document.folders?.map((folder) => (
                <span key={`f${folder.id}`} className="flex min-w-0 items-center gap-1.5">
                  <span className="max-w-[140px] truncate">{folder.name}</span>
                  <span aria-hidden="true">/</span>
                </span>
              ))}
              {document.ancestors?.map((ancestor) => (
                <span key={ancestor.id} className="flex min-w-0 items-center gap-1.5">
                  <Link to={`/document/${ancestor.id}`} className="max-w-[160px] truncate hover:text-ink">{ancestor.title || "Sans titre"}</Link>
                  <span aria-hidden="true">/</span>
                </span>
              ))}
              <span className="truncate font-medium text-ink">{title || "Sans titre"}</span>
            </nav>
            <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
              {collabLive && <CollabPresence peers={collab.peers} status={collab.status} />}
              <span role="status" className="flex items-center gap-1.5 px-2 text-muted">
                {collabLive && collab.status === "offline" ? (
                  <><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-coral" />Hors ligne · reconnexion…</>
                ) : saving ? (
                  <><span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo" />Enregistrement…</>
                ) : (
                  <><svg aria-hidden="true" className="h-3.5 w-3.5 text-neon-dot" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5 9-10" /></svg>Enregistré</>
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
                const cls = `flex min-h-[34px] items-center gap-1.5 rounded-[9px] px-2.5 ${isPublic ? "bg-neon-tint text-neon-ink" : "text-ink-2"}`;
                return hasPermission("modifyDocument")
                  ? <button type="button" onClick={handleTogglePublic} title={isPublic ? "Rendre privé" : "Rendre public"} className={`${cls} cursor-pointer transition hover:bg-chip`}>{content}</button>
                  : <span className={cls}>{content}</span>;
              })()}
              {canModify && (
                <button type="button" onClick={() => setShowMoveModal(true)} aria-label="Déplacer la page" title="Déplacer la page" className="icon-btn h-[34px] w-[34px] rounded-[9px] text-ink-2">
                  <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM10 13h6M13 10l3 3-3 3" /></svg>
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const next = !document.favorite;
                  setDocument((previous) => (previous ? { ...previous, favorite: next } : previous));
                  if (!(await setFavorite(document.id, next))) setDocument((previous) => (previous ? { ...previous, favorite: !next } : previous));
                }}
                aria-pressed={Boolean(document.favorite)}
                aria-label={document.favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
                title={document.favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
                className={`icon-btn h-[34px] w-[34px] rounded-[9px] ${document.favorite ? "text-coral" : "text-ink-2"}`}
              >
                <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill={document.favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></svg>
              </button>
              <button
                type="button"
                onClick={() => (showComments ? setShowComments(false) : openComments(null))}
                aria-pressed={showComments}
                aria-label={`Commentaires (${openThreads.length} ouverts)`}
                title="Commentaires"
                className={`icon-btn relative h-[34px] w-[34px] rounded-[9px] ${showComments ? "bg-coral-tint text-coral-ink" : "text-ink-2"}`}
              >
                <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z" /></svg>
                {openThreads.length > 0 && <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-[10px] font-bold text-white">{openThreads.length}</span>}
              </button>
              <ExportMenu title={title} type={document.type} text={text} subPages={document.children ?? []} />
              <button type="button" onClick={handleOpenHistory} aria-label="Historique des versions" title="Historique des versions" className="icon-btn h-[34px] w-[34px] rounded-[9px] text-ink-2">
                <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>
              </button>
              {hasPermission("deleteDocument") && (
                <button type="button" onClick={handleDelete} aria-label="Supprimer le document" title="Supprimer le document" className="icon-btn h-[34px] w-[34px] rounded-[9px] text-ink-2 hover:bg-danger-tint hover:text-danger-ink">
                  <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
                </button>
              )}
              {canUseAi && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAiChat(!showAiChat);
                    setShowComments(false);
                  }}
                  aria-pressed={showAiChat}
                  className={`flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[9px] px-3 font-semibold transition ${showAiChat ? "bg-indigo text-white hover:bg-indigo-ink" : "border border-line-strong bg-paper text-ink hover:bg-paper-soft"}`}
                >
                  <svg aria-hidden="true" className="h-[15px] w-[15px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">{sparkle}<path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z" /></svg>
                  Assistant
                </button>
              )}
            </div>
          </header>
        ) : <div className="h-3" />}

        {actionError && !conflict && (
          <div role="alert" className="mx-3 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-danger/30 bg-danger-tint px-4 py-3 text-sm text-danger-ink">
            <p className="min-w-0 flex-1">{actionError.message}</p>
            <div className="flex gap-2">
              {actionError.retrySave && (
                <button type="button" onClick={() => void saveDocument(title, text, isPublic)} className="btn-primary">Réessayer</button>
              )}
              <button type="button" onClick={() => setActionError(null)} className="btn-secondary">Fermer</button>
            </div>
          </div>
        )}

        {conflict && (
          <div role="alert" className="mx-3 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-danger/30 bg-danger-tint px-4 py-3 text-sm text-danger-ink">
            <p className="min-w-0 flex-1">
              Cette page a été modifiée ailleurs (assistant, autre onglet ou autre utilisateur). Vos dernières modifications ne sont pas enregistrées.
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={reloadSavedVersion} className="btn-secondary">Recharger la version enregistrée</button>
              <button type="button" onClick={keepMyVersion} className="btn-primary">Garder ma version</button>
            </div>
          </div>
        )}

        {(() => {
          const cover = coverStyle(document.cover, typeStyle.cover);
          return (
            <div className={`group relative mx-3 h-[140px] rounded-[14px] sm:h-[180px] ${cover.className}`} style={cover.style}>
              {canModify && <CoverPicker value={document.cover ?? null} onChange={(next) => void saveAppearance({ cover: next })} />}
            </div>
          );
        })()}

        <div className="mx-auto flex max-w-[760px] flex-col gap-[18px] px-5 sm:px-10">
          <IconPicker
            value={document.icon ?? null}
            editable={canModify}
            onChange={(next) => void saveAppearance({ icon: next })}
            fallback={<svg aria-hidden="true" className="h-[34px] w-[34px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">{docTypeIcons[document.type]}</svg>}
          />

          {canModify ? (
            <input
              type="text"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              onKeyDown={(e) => {
                // Like Notion: Enter or ↓ in the title continues in the page.
                if ((e.key === "Enter" || e.key === "ArrowDown") && document.type === "TEXT") {
                  e.preventDefault();
                  editorRef.current?.focusStart();
                }
              }}
              placeholder="Sans titre"
              aria-label="Titre du document"
              className="w-full bg-transparent font-display text-[36px] leading-[1.05] font-bold tracking-[-0.03em] text-ink outline-none placeholder:text-line-strong sm:text-[46px]"
            />
          ) : (
            <h1 className="font-display text-[36px] leading-[1.05] font-bold tracking-[-0.03em] text-ink sm:text-[46px]">
              {title || "Sans titre"}
            </h1>
          )}

          <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-sm leading-relaxed">
            <dt className="text-muted">Type</dt>
            <dd><span className={`pill font-medium ${typeStyle.chip}`}>{typeStyle.label}</span></dd>
            <dt className="text-muted">Modifié</dt>
            <dd className="font-mono text-[13px] text-ink-2">{new Date(document.last_update).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}</dd>
          </dl>

          <hr className="my-1 border-line-soft" />

          {canModify && (document.type === "TEXT" || document.type === "TODO") && (document.type === "TEXT" ? !text.trim() : !/"title"/.test(text)) && (
            <TemplatePicker
              documentId={document.id}
              type={document.type}
              onApplied={() => {
                notifyDocumentsChanged();
                reloadSavedVersion();
              }}
            />
          )}

          {document.type === "DATABASE" && (
            <div className="pb-20">
              <DatabaseEditor key={loadedVersion} data={text} onChange={handleTextChange} readOnly={!canModify} />
            </div>
          )}

          {document.type === "TODO" && (
            <div className="pb-20">
              <TodoEditor key={loadedVersion} data={text} onChange={handleTextChange} readOnly={!canModify} />
            </div>
          )}

          {document.type === "TEXT" && (
            <div className="pb-20">
              <TextDocumentEditor
                key={`${document.id}-${loadedVersion}-${collab.mode === "seed" ? "ready" : collab.mode}`}
                ref={editorRef}
                documentId={document.id}
                markdown={text}
                // While the room is joined, the page is shown read-only (a few ms).
                editable={canModify && collab.mode !== "pending"}
                comments={
                  isAuthenticated
                    ? {
                        anchors: openThreads.filter((thread) => thread.quote).map((thread) => ({ id: thread.id, quote: thread.quote! })),
                        active: showComments ? activeComment : null,
                        onOpen: (threadId) => openComments(null, threadId),
                        onComment: (quote) => openComments(quote),
                      }
                    : undefined
                }
                collab={collabLive && collab.connection ? { connection: collab.connection, user: { name: user?.username ?? "Quelqu’un", color: userColor(user?.id ?? 0) }, seed: collab.mode === "seed" } : undefined}
                canUseAi={canUseAi}
                subPages={subPages}
                onChange={handleTextChange}
                onCreateSubPage={createChildPage}
                onOpenPage={(pageId) => navigate(`/document/${pageId}`)}
              />
            </div>
          )}
        </div>

        {document.type === "EXCEL" && (
          <div className="mx-3 mb-3 mt-[18px] flex h-[70vh] flex-col overflow-hidden rounded-2xl border border-line-strong sm:mx-5">
            <SpreadsheetEditor key={loadedVersion} data={text} onChange={handleTextChange} readOnly={!canModify} />
          </div>
        )}

        {(() => {
          // Text pages show embedded sub-pages as blocks; list the others here.
          const embedded = new Set(document.type === "TEXT" ? [...text.matchAll(/^::page\[(\d+)\]::/gm)].map((match) => Number(match[1])) : []);
          const loose = (document.children ?? []).filter((child) => !embedded.has(child.id));
          if (!loose.length) return null;
          return (
            <section aria-label="Sous-pages" className="mx-auto flex max-w-[760px] flex-col gap-1 px-5 pb-16 sm:px-10">
              <h2 className="eyebrow px-2 pb-1">Sous-pages</h2>
              {loose.map((child) => <SubPageBlock key={child.id} page={child} />)}
            </section>
          );
        })()}

        {document.backlinks && document.backlinks.length > 0 && (
          <section aria-label="Mentionnée dans" className="mx-auto flex max-w-[760px] flex-col gap-1 px-5 pb-10 sm:px-10">
            <h2 className="eyebrow px-2 pb-1">Mentionnée dans</h2>
            {document.backlinks.map((page) => <SubPageBlock key={page.id} page={page} />)}
          </section>
        )}

        {/* Room to scroll past the end, like Notion; clicking it resumes writing at the end. */}
        {document.type === "TEXT" && (
          <div
            aria-hidden="true"
            onClick={canModify ? () => editorRef.current?.focusEnd() : undefined}
            className={`h-[45vh] ${canModify ? "cursor-text" : ""}`}
          />
        )}
      </div>

      {/* AI Chat Panel */}
      {canUseAi && showAiChat && (
        <aside aria-label="Assistant IA" className="flex min-h-[520px] min-w-0 flex-[1_1_340px] flex-col border-t border-line-soft bg-paper-warm xl:h-full xl:min-h-0 xl:border-t-0 xl:border-l">
          <Suspense fallback={<p className="m-auto text-sm text-muted">Chargement de l’assistant…</p>}>
            <AiChat
              documentId={document.id}
              variant="panel"
              onClose={() => setShowAiChat(false)}
              onDocumentsChanged={(ids) => ids.includes(document.id) && handleExternalChange()}
            />
          </Suspense>
        </aside>
      )}

      {isAuthenticated && showComments && (
        <aside aria-label="Commentaires" className="flex min-h-[420px] min-w-0 flex-[1_1_320px] flex-col border-t border-line-soft bg-paper-warm xl:h-full xl:min-h-0 xl:max-w-[400px] xl:border-t-0 xl:border-l">
          <CommentsPanel
            documentId={document.id}
            threads={threads}
            onChange={loadComments}
            draftQuote={draftQuote}
            onDraftDone={() => setDraftQuote(null)}
            active={activeComment}
            onActivate={setActiveComment}
            isAnchored={isAnchored}
            onClose={() => setShowComments(false)}
          />
        </aside>
      )}

      {showHistory && document && (
        <HistoryDialog
          documentId={document.id}
          type={document.type}
          current={{ title, text }}
          canModify={canModify}
          onClose={() => setShowHistory(false)}
          onRestored={() => {
            notifyDocumentsChanged();
            reloadSavedVersion();
          }}
        />
      )}
    </div>
  );
};
