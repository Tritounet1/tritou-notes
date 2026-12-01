import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { usePageTitle } from "./hooks/usePageTitle";
import { splitTitleEmoji } from "./utils/titleEmoji";
import { useNavigate, useParams } from "react-router-dom";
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
import { DocumentToolbar } from "./components/document/DocumentToolbar";
import { OutlineList } from "./components/PageOutline";
import { useHeadings } from "./hooks/useHeadings";
import { usePageComments } from "./hooks/usePageComments";
import { TemplatePicker } from "./components/TemplatePicker";
import { CommentsPanel } from "./components/CommentsPanel";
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
  usePageTitle(document ? `${document.icon ? `${document.icon} ` : ""}${title || "Sans titre"}` : undefined);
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
  const editorRoot = useCallback(() => window.document.querySelector<HTMLElement>(".print-area .doc-editor"), []);
  const headings = useHeadings(editorRoot, document?.type === "TEXT", `${loadedVersion}-${collab.mode}`);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showAiChat, setShowAiChat] = useState(false);
  const {
    threads, openThreads, loadComments, showComments, setShowComments, draftQuote, setDraftQuote,
    activeComment, setActiveComment, openComments, isAnchored,
  } = usePageComments(document?.id ?? null, isAuthenticated, text, () => setShowAiChat(false));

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



  return (
    <div className={`flex flex-wrap items-stretch xl:h-[calc(100vh-20px)] ${isAuthenticated ? "" : "paper m-2.5 min-h-[calc(100vh-20px)] overflow-hidden"}`}>
      {confirmDialog}
      {showMoveModal && (
        <MovePageModal documentId={document.id} currentParentId={document.parentId} currentFolderId={document.folderId} onMoved={handleMoved} onClose={() => setShowMoveModal(false)} />
      )}
      <div className="print-area min-w-0 flex-[999_1_540px] xl:h-full xl:overflow-y-auto">
        {isAuthenticated ? (
          <DocumentToolbar
            document={document}
            title={title}
            text={text}
            isPublic={isPublic}
            saving={saving}
            collab={collabLive ? { peers: collab.peers, status: collab.status } : null}
            canModify={canModify}
            canDelete={hasPermission("deleteDocument")}
            canUseAi={canUseAi}
            openComments={openThreads.length}
            showComments={showComments}
            showAiChat={showAiChat}
            onTogglePublic={handleTogglePublic}
            onMove={() => setShowMoveModal(true)}
            onToggleFavorite={async () => {
              const next = !document.favorite;
              setDocument((previous) => (previous ? { ...previous, favorite: next } : previous));
              if (!(await setFavorite(document.id, next))) setDocument((previous) => (previous ? { ...previous, favorite: !next } : previous));
            }}
            onToggleComments={() => (showComments ? setShowComments(false) : openComments(null))}
            onOpenHistory={handleOpenHistory}
            onDelete={handleDelete}
            onToggleAiChat={() => {
              setShowAiChat(!showAiChat);
              setShowComments(false);
            }}
          />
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
            <div className={`group relative mx-3 h-[96px] rounded-[14px] sm:h-[180px] max-[839px]:mx-0 max-[839px]:rounded-none ${cover.className}`} style={cover.style}>
              {canModify && <CoverPicker value={document.cover ?? null} onChange={(next) => void saveAppearance({ cover: next })} />}
            </div>
          );
        })()}

        <div className="relative mx-auto flex max-w-[760px] flex-col gap-[18px] px-5 sm:px-10 max-[639px]:gap-3">
          {/* Outline of the page in the right margin (wide screens, three titles or more). */}
          {document.type === "TEXT" && !showComments && !showAiChat && headings.length >= 3 && (
            <aside aria-label="Sommaire de la page" className="absolute top-0 left-full hidden h-full w-52 2xl:block">
              <div className="sticky top-8 max-h-[calc(100vh-80px)] overflow-y-auto">
                <span className="eyebrow px-2">Sur cette page</span>
                <OutlineList headings={headings} compact />
              </div>
            </aside>
          )}
          <IconPicker
            value={document.icon ?? null}
            editable={canModify}
            onChange={(next) => void saveAppearance({ icon: next })}
            fallback={<svg aria-hidden="true" className="h-[34px] w-[34px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">{docTypeIcons[document.type]}</svg>}
          />

          {/* Imported pages often carry their emoji in the title: one click makes it the icon. */}
          {canModify && !document.icon && (() => {
            const split = splitTitleEmoji(title);
            return split ? (
              <button
                type="button"
                onClick={() => {
                  void saveAppearance({ icon: split.emoji });
                  handleTitleChange(split.rest);
                }}
                className="-mb-2 self-start cursor-pointer rounded-lg px-2 py-1 text-xs text-muted transition hover:bg-chip hover:text-ink"
              >
                Utiliser {split.emoji} comme icône de la page
              </button>
            ) : null;
          })()}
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
              className="w-full bg-transparent font-display text-[28px] leading-[1.1] font-bold tracking-[-0.03em] text-ink outline-none placeholder:text-line-strong sm:text-[46px]"
            />
          ) : (
            <h1 className="font-display text-[28px] leading-[1.1] font-bold tracking-[-0.03em] text-ink sm:text-[46px]">
              {title || "Sans titre"}
            </h1>
          )}

          <dl className="grid grid-cols-[120px_1fr] gap-y-1.5 text-sm leading-relaxed max-[639px]:grid-cols-[auto_1fr] max-[639px]:gap-x-3 max-[639px]:text-[13px]">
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
              <DatabaseEditor key={loadedVersion} data={text} onChange={handleTextChange} readOnly={!canModify} documentId={document.id} onReload={handleExternalChange} />
            </div>
          )}

          {document.type === "TODO" && (
            <div className="pb-20">
              <TodoEditor key={loadedVersion} data={text} onChange={handleTextChange} readOnly={!canModify} viewKey={`todo-view:${document.id}`} />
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
        <aside aria-label="Assistant IA" className="flex min-h-[520px] min-w-0 flex-[1_1_340px] flex-col border-t border-line-soft bg-paper-warm xl:h-full xl:min-h-0 xl:border-t-0 xl:border-l max-[839px]:fixed max-[839px]:inset-x-0 max-[839px]:top-0 max-[839px]:bottom-0 max-[839px]:z-50 max-[839px]:min-h-0 max-[839px]:border-t-0 max-[839px]:pb-[env(safe-area-inset-bottom)]">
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
        <aside aria-label="Commentaires" className="flex min-h-[420px] min-w-0 flex-[1_1_320px] flex-col border-t border-line-soft bg-paper-warm xl:h-full xl:min-h-0 xl:max-w-[400px] xl:border-t-0 xl:border-l max-[839px]:fixed max-[839px]:inset-x-0 max-[839px]:top-0 max-[839px]:bottom-0 max-[839px]:z-50 max-[839px]:min-h-0 max-[839px]:border-t-0 max-[839px]:pb-[env(safe-area-inset-bottom)]">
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
