import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { Placeholder } from "@tiptap/extensions";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { Selection } from "@tiptap/pm/state";
import { EditorContent, ReactNodeViewRenderer, useEditor, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { apiFetch } from "../api";
import { AiImageModal } from "../components/AiImageModal";
import { ImageUploadModal } from "../components/ImageUploadModal";
import type { SubPage } from "../components/SubPageBlock";
import { serializeDocumentImage, type DocumentImageBlock } from "../utils/documentImages";
import { jsonToMarkdownTable, templateToMarkdown } from "../utils/jsonToMarkdown";
import { EditorBehaviors, insertBlocks } from "./behaviors";
import { BlockHandle } from "./BlockHandle";
import { MAX_FILE_SIZE, serializeDocumentFile } from "../utils/documentFiles";
import { AiSelectionResult } from "./AiSelection";
import { AI_ACTIONS, type AiRequest } from "./aiActions";
import { MobileToolbar } from "./MobileToolbar";
import { isTouchDevice } from "../utils/device";
import type { CollabConnection } from "./collab";
import { CommentHighlights, commentHighlightsKey, type CommentAnchor } from "./commentHighlights";
import { ScrapeDialog, SchedulerPickerDialog } from "./InsertDialogs";
import { Callout, CodeFence, EmbedBlock, markdownExtensions, Toggle } from "./markdownNodes";
import { BlocksContext, type EditorBlocksContext } from "./blocksContext";
import { CalloutView, CodeFenceView, EmbedBlockView, ToggleView } from "./nodeViews";
import type { SlashAction } from "./slashCommands";
import { PageMentionMenu, SlashMenu } from "./SlashMenu";

// The editor of text pages: what you type is shown formatted right away (Notion-like), and the
// page is still stored as Markdown. "/" opens the block menu; selecting text shows a format bar.

export interface TextDocumentEditorHandle {
  focusStart: () => void;
  focusEnd: () => void;
}

interface TextDocumentEditorProps {
  documentId: number;
  /** Initial content; the editor is remounted (key) when the page is reloaded. */
  markdown: string;
  editable: boolean;
  canUseAi: boolean;
  subPages: SubPage[];
  /** `remote`: the change came from someone else (real-time editing), it is not to be saved here. */
  onChange: (markdown: string, remote?: boolean) => void;
  /** Real-time editing: the room's document replaces `markdown`, which only fills an empty room. */
  collab?: {
    connection: CollabConnection;
    user: { name: string; color: string };
    /** This client fills the room (it was empty) with `markdown`. */
    seed: boolean;
  };
  /** Comment threads: their passages are highlighted, and "Commenter" starts one on a selection. */
  comments?: {
    anchors: CommentAnchor[];
    active: number | null;
    onOpen: (id: number) => void;
    onComment: (quote: string) => void;
  };
  /** Creates a sub-page and returns its id (null on failure, reported by the page). */
  onCreateSubPage: () => Promise<number | null>;
  onOpenPage: (id: number) => void;
}

const SCRAPE_POLL_MS = 3000;
const SCRAPE_MAX_POLLS = 60; // 3 minutes

/** Finds the paragraph whose text is exactly `text`. */
const findParagraph = (editor: Editor, text: string) => {
  let found: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, position) => {
    if (found) return false;
    if (node.type.name === "paragraph" && node.textContent === text) found = { from: position, to: position + node.nodeSize };
    return !found;
  });
  return found as { from: number; to: number } | null;
};

const FormatButton = ({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    aria-pressed={active}
    onMouseDown={(event) => event.preventDefault()}
    onClick={onClick}
    className={`flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-lg px-2 text-[13px] transition ${active ? "bg-white/15 text-neon" : "text-white hover:bg-white/10"}`}
  >
    {children}
  </button>
);

const FormatBar = ({ editor, onComment, onAi }: { editor: Editor; onComment?: (quote: string) => void; onAi?: (request: AiRequest) => void }) => {
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const setLink = () => {
    const href = (linkDraft ?? "").trim();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (href) chain.setLink({ href: /^[a-z][a-z0-9+.-]*:/i.test(href) ? href : `https://${href}` }).run();
    else chain.unsetLink().run();
    setLinkDraft(null);
  };
  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: "top", offset: 8 }}
      shouldShow={({ editor: current, state }) => current.isEditable && !state.selection.empty && !current.isActive("codeFence") && !current.isActive("embedBlock")}
      className="flex items-center gap-0.5 rounded-xl bg-ink p-1 shadow-[0_12px_30px_-10px_rgba(28,27,25,0.5)]"
    >
      {aiOpen && onAi ? (
        <div role="menu" aria-label="Actions IA" className="flex max-w-[560px] flex-wrap items-center gap-0.5">
          {AI_ACTIONS.map((item) => (
            <FormatButton
              key={item.label}
              label={item.label}
              active={false}
              onClick={() => {
                const { from, to } = editor.state.selection;
                const text = editor.state.doc.textBetween(from, to, "\n\n").trim();
                setAiOpen(false);
                if (text) onAi({ ...item, text, from, to });
              }}
            >
              <span className="whitespace-nowrap">{item.label}</span>
            </FormatButton>
          ))}
          <FormatButton label="Retour" active={false} onClick={() => setAiOpen(false)}>←</FormatButton>
        </div>
      ) : linkDraft !== null ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setLink();
          }}
          className="flex items-center gap-1"
        >
          <input
            autoFocus
            value={linkDraft}
            onChange={(event) => setLinkDraft(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setLinkDraft(null)}
            placeholder="https://…"
            aria-label="Adresse du lien"
            className="h-8 w-56 rounded-lg bg-white/10 px-2 text-[13px] text-white outline-none placeholder:text-white/50"
          />
          <FormatButton label="Valider le lien" active={false} onClick={setLink}>OK</FormatButton>
        </form>
      ) : (
        <>
          <FormatButton label="Gras (⌘B)" active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><b>B</b></FormatButton>
          <FormatButton label="Italique (⌘I)" active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}><i className="font-serif">I</i></FormatButton>
          <FormatButton label="Barré (⌘⇧S)" active={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}><s>S</s></FormatButton>
          <FormatButton label="Code (⌘E)" active={editor.isActive("code")} onClick={() => editor.chain().focus().toggleCode().run()}><span className="font-mono">{"</>"}</span></FormatButton>
          <FormatButton label="Lien" active={editor.isActive("link")} onClick={() => setLinkDraft(editor.getAttributes("link").href ?? "")}>
            <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></svg>
          </FormatButton>
          <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-white/15" />
          <FormatButton label="Titre 1" active={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>H1</FormatButton>
          <FormatButton label="Titre 2" active={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>H2</FormatButton>
          <FormatButton label="Liste de tâches" active={editor.isActive("taskList")} onClick={() => editor.chain().focus().toggleTaskList().run()}>☐</FormatButton>
          {onAi && (
            <>
              <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-white/15" />
              <FormatButton label="Actions IA (résumer, traduire, reformuler…)" active={false} onClick={() => setAiOpen(true)}>
                <span className="font-semibold text-neon">✨ IA</span>
              </FormatButton>
            </>
          )}
          {onComment && (
            <>
              <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-white/15" />
              <FormatButton
                label="Commenter"
                active={false}
                onClick={() => {
                  const { from, to } = editor.state.selection;
                  const quote = editor.state.doc.textBetween(from, to, "\n").trim();
                  if (quote) onComment(quote);
                }}
              >
                <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z" /></svg>
              </FormatButton>
            </>
          )}
        </>
      )}
    </BubbleMenu>
  );
};

export const TextDocumentEditor = forwardRef<TextDocumentEditorHandle, TextDocumentEditorProps>(
  ({ documentId, markdown, editable, canUseAi, subPages, onChange, collab, comments, onCreateSubPage, onOpenPage }, ref) => {
    const commentsRef = useRef(comments);
    useEffect(() => {
      commentsRef.current = comments;
    });
    const [dialog, setDialog] = useState<{ action: SlashAction | "files"; position: number; files?: File[] } | null>(null);
    const [pendingLinkId, setPendingLinkId] = useState<string | null>(null);
    const [aiRequest, setAiRequest] = useState<AiRequest | null>(null);
    const [aiPicker, setAiPicker] = useState(false);
    // Phones and tablets: a toolbar above the keyboard instead of the selection bubble.
    const touch = useMemo(isTouchDevice, []);
    const selectedText = () => {
      const { from, to } = editor.state.selection;
      return editor.state.doc.textBetween(from, to, "\n").trim();
    };
    const polls = useRef(new Set<ReturnType<typeof setInterval>>());
    /** The Markdown last reported (or loaded), to tell real edits from normalisation. */
    const saved = useRef<string | null>(null);
    /** True while the room is filled from the page's Markdown (not an edit). */
    const seeding = useRef(false);
    /** The page's Markdown when the editor was created (what fills an empty room). */
    const seedMarkdown = useRef(markdown);

    // Handlers read by the extensions at each use (they are created once with the editor).
    const live = useRef({ canUseAi, onChange, onCreateSubPage, onOpenPage, open: (action: SlashAction, position: number) => setDialog({ action, position }) });

    const editor = useEditor({
      editable,
      immediatelyRender: true,
      ...(collab ? {} : { content: markdown, contentType: "markdown" as const }),
      extensions: [
        ...(collab
          ? [
              Collaboration.configure({ document: collab.connection.doc }),
              CollaborationCaret.configure({ provider: { awareness: collab.connection.awareness }, user: collab.user }),
            ]
          : []),
        ...markdownExtensions({ collaborative: Boolean(collab) }).map((extension) =>
          extension === EmbedBlock
            ? EmbedBlock.extend({ addNodeView: () => ReactNodeViewRenderer(EmbedBlockView) })
            : extension === CodeFence
              ? CodeFence.extend({ addNodeView: () => ReactNodeViewRenderer(CodeFenceView) })
              : extension === Callout
                ? Callout.extend({ addNodeView: () => ReactNodeViewRenderer(CalloutView) })
                : extension === Toggle
                  ? Toggle.extend({ addNodeView: () => ReactNodeViewRenderer(ToggleView) })
                  : extension,
        ),
        Placeholder.configure({
          placeholder: ({ node, editor: current }) => {
            if (node.type.name === "heading") return `Titre ${node.attrs.level}`;
            return current.isEmpty ? "Commencez à écrire, ou tapez « / » pour insérer un bloc…" : "Tapez « / » pour les commandes…";
          },
        }),
        SlashMenu.configure({
          getContext: () => ({ actions: { open: (action, position) => live.current.open(action, position) }, can: () => live.current.canUseAi }),
        }),
        PageMentionMenu,
        CommentHighlights.configure({
          getAnchors: () => ({ anchors: commentsRef.current?.anchors ?? [], active: commentsRef.current?.active ?? null }),
          onOpen: (id) => commentsRef.current?.onOpen(id),
        }),
        EditorBehaviors.configure({
          getContext: () => ({
            onLinkBlock: (id) => setPendingLinkId(id),
            onImageFiles: (files, position) => setDialog({ action: "files", position, files }),
            onOtherFiles: (files, position) => void uploadAttachments.current(files, position),
          }),
        }),
      ],
      editorProps: { attributes: { class: "doc-editor", "aria-label": "Contenu du document" } },
      onCreate: ({ editor: current }) => {
        saved.current ??= current.getMarkdown().trimEnd();
        if (collab?.seed) {
          // An empty room: this client fills it from the page (once the sync plugin is bound).
          setTimeout(() => {
            seeding.current = true;
            current.commands.setContent(seedMarkdown.current, { contentType: "markdown" });
            seeding.current = false;
            saved.current = current.getMarkdown().trimEnd();
            collab.connection.seeded();
          });
        }
      },
      // Only real edits are reported: opening a page (normalisation, the empty line kept at the
      // end) must not save it, and read-only pages never do.
      onUpdate: ({ editor: current, transaction }) => {
        if (collab) {
          // Real-time: others' changes keep the page's text current; ours are sent to be saved.
          const next = current.getMarkdown();
          const remote = Boolean(transaction.getMeta(ySyncPluginKey)?.isChangeOrigin);
          // The room's first render (before onCreate) is not a change.
          if (seeding.current || saved.current === null || next.trimEnd() === saved.current) return;
          saved.current = next.trimEnd();
          live.current.onChange(next, remote || !current.isEditable);
          return;
        }
        if (!current.isEditable) return;
        const next = current.getMarkdown();
        // Changes made while the editor is created (before onCreate) come from normalisation.
        if (saved.current === null || next.trimEnd() === saved.current) {
          saved.current = next.trimEnd();
          return;
        }
        saved.current = next.trimEnd();
        live.current.onChange(next);
      },
    });

    useEffect(() => {
      editor.setEditable(editable);
    }, [editor, editable]);

    // New threads, or another one opened: the highlights are rebuilt.
    const anchorsKey = JSON.stringify([comments?.anchors, comments?.active]);
    useEffect(() => {
      if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(commentHighlightsKey, true).setMeta("addToHistory", false));
    }, [editor, anchorsKey]);

    useEffect(() => {
      const running = polls.current;
      return () => running.forEach(clearInterval);
    }, []);

    // Synchronous (unlike commands.focus): keys typed right after Enter in the title land here.
    useImperativeHandle(ref, () => {
      const focusAt = (atEnd: boolean) => {
        const { state, view } = editor;
        view.dispatch(state.tr.setSelection(atEnd ? Selection.atEnd(state.doc) : Selection.atStart(state.doc)).scrollIntoView());
        view.focus();
      };
      return { focusStart: () => focusAt(false), focusEnd: () => focusAt(true) };
    }, [editor]);

    // Files attached to the page: uploaded one after the other, each inserted as a ::file block.
    const [attachmentStatus, setAttachmentStatus] = useState<string | null>(null);
    const uploadAttachments = useRef<(files: File[], position: number) => Promise<void>>(async () => {});
    uploadAttachments.current = async (files: File[], position: number) => {
      let at = position;
      for (const [index, file] of files.entries()) {
        if (file.size > MAX_FILE_SIZE) {
          setAttachmentStatus(`${file.name} dépasse 25 Mo.`);
          continue;
        }
        setAttachmentStatus(`Envoi de ${file.name} (${index + 1}/${files.length})…`);
        const body = new FormData();
        body.append("file", file);
        const res = await apiFetch(`/api/documents/${documentId}/files`, { method: "POST", body }).catch(() => null);
        const data = await res?.json().catch(() => null);
        if (!res?.ok) {
          setAttachmentStatus(data?.message ?? `${file.name} n’a pas pu être envoyé.`);
          continue;
        }
        at = insertBlocks(editor, at, [embed(serializeDocumentFile({ id: data.id, name: data.filename, size: data.size, pdf: data.mimeType === "application/pdf" }))]);
      }
      setAttachmentStatus((status) => (status?.startsWith("Envoi") ? null : status));
    };
    const filePicker = useRef<HTMLInputElement>(null);
    const filePosition = useRef(0);

    /** The AI reads an image or a PDF of the page and writes its text or its tasks below it. */
    const extract = async (source: { kind: "image" | "file"; id: string }, mode: "text" | "tasks", after: number) => {
      const res = await apiFetch("/api/ai/extract", { method: "POST", body: JSON.stringify({ documentId, ...source, mode }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message ?? "L’extraction a échoué.");
      editor.chain().insertContentAt(Math.min(after, editor.state.doc.content.size), String(data.markdown ?? ""), { contentType: "markdown" }).run();
    };
    const extractRef = useRef(extract);
    extractRef.current = extract;

    const context = useMemo<EditorBlocksContext>(
      () => ({ documentId, subPages, pendingLinkId, onLinkOpened: () => setPendingLinkId(null), ...(canUseAi && editable && { onExtract: (source, mode, after) => extractRef.current(source, mode, after) }) }),
      [documentId, subPages, pendingLinkId, canUseAi, editable],
    );

    const embed = (source: string) => ({ type: "embedBlock", attrs: { source } });

    const insertImages = (images: DocumentImageBlock[]) => {
      if (!dialog) return;
      // The upload dialog may insert in several batches: the next ones go after these.
      const after = insertBlocks(editor, dialog.position, images.map((image) => embed(serializeDocumentImage(image))));
      setDialog((current) => (current ? { ...current, position: after } : current));
    };

    const createSubPage = async (position: number) => {
      const id = await live.current.onCreateSubPage();
      if (id === null) return;
      insertBlocks(editor, position, [embed(`::page[${id}]::`)]);
      live.current.onOpenPage(id);
    };

    const scrape = async (url: string, position: number) => {
      setDialog(null);
      const placeholder = `⏳ Scraping de ${url} en cours…`;
      insertBlocks(editor, position, [{ type: "paragraph", content: [{ type: "text", text: placeholder }] }]);
      const finish = (replacement: string) => {
        const range = findParagraph(editor, placeholder);
        if (range && !editor.isDestroyed) editor.chain().insertContentAt(range, replacement, { contentType: "markdown" }).run();
      };
      try {
        const created = await apiFetch("/api/instance-scrape", { method: "POST", body: JSON.stringify({ url }) });
        if (!created.ok) throw new Error();
        const { id: instanceId } = await created.json();
        let count = 0;
        const timer = setInterval(async () => {
          count += 1;
          const stop = (replacement: string) => {
            clearInterval(timer);
            polls.current.delete(timer);
            finish(replacement);
          };
          try {
            const res = await apiFetch(`/api/instance-scrape/${instanceId}`);
            if (!res.ok) throw new Error();
            const data = await res.json();
            if (data.status === "FINISHED") {
              const template = data.scraper?.display_template;
              stop(template?.length ? templateToMarkdown(data.response, template) : jsonToMarkdownTable(data.response));
            } else if (data.status === "ERROR") stop(`**Erreur de scraping** : impossible de scraper ${url}`);
            else if (count >= SCRAPE_MAX_POLLS) stop(`**Scraping trop long** : le résultat de ${url} sera visible dans Instances.`);
          } catch {
            stop("**Erreur** : le scraping a échoué");
          }
        }, SCRAPE_POLL_MS);
        polls.current.add(timer);
      } catch {
        finish("**Erreur** : impossible de lancer le scraping");
      }
    };

    useEffect(() => {
      live.current = {
        canUseAi, onChange, onCreateSubPage, onOpenPage,
        // The sub-page flow needs no dialog: it starts as soon as it is chosen.
        open: (action, position) => {
          if (action === "page") return void createSubPage(position);
          if (action === "file") {
            // The native file picker: no dialog of our own.
            filePosition.current = position;
            filePicker.current?.click();
            return;
          }
          setDialog({ action, position });
        },
      };
    });

    const closeDialog = () => {
      setDialog(null);
      editor.commands.focus();
    };

    return (
      <BlocksContext.Provider value={context}>
        {/* Links to the app's pages (mentions) open in the app: on click when reading, ⌘/Ctrl+click when editing. */}
        <div
          className="contents"
          onClickCapture={(event) => {
            const anchor = (event.target as HTMLElement).closest("a");
            const id = anchor?.getAttribute("href")?.match(/^\/document\/(\d+)$/)?.[1];
            if (!id || (editable && !(event.metaKey || event.ctrlKey))) return;
            event.preventDefault();
            event.stopPropagation();
            onOpenPage(Number(id));
          }}
        >
        {editable && !touch && <FormatBar editor={editor} onComment={comments ? (quote) => commentsRef.current?.onComment(quote) : undefined} onAi={canUseAi ? setAiRequest : undefined} />}
        {editable && touch && (
          <MobileToolbar
            editor={editor}
            onComment={comments ? () => commentsRef.current?.onComment(selectedText()) : undefined}
            onAi={canUseAi ? () => setAiPicker(true) : undefined}
          />
        )}
        {aiPicker && (
          <div role="dialog" aria-label="Actions IA" className="fixed inset-x-0 bottom-0 z-50 flex flex-col gap-1 rounded-t-3xl bg-paper p-3 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-[0_-18px_50px_-12px_rgba(28,27,25,0.35)]">
            <span className="eyebrow px-2 pb-1">✨ Actions IA sur la sélection</span>
            {AI_ACTIONS.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setAiPicker(false);
                  const { from, to } = editor.state.selection;
                  const text = editor.state.doc.textBetween(from, to, "\n\n").trim();
                  if (text) setAiRequest({ ...item, text, from, to });
                }}
                className="cursor-pointer rounded-xl px-3 py-2.5 text-left text-[15px] text-ink active:bg-chip"
              >
                {item.label}
              </button>
            ))}
            <button type="button" onClick={() => setAiPicker(false)} className="btn-secondary mt-1">Annuler</button>
          </div>
        )}
        {aiRequest && <AiSelectionResult editor={editor} request={aiRequest} onClose={() => setAiRequest(null)} />}
        {editable && <BlockHandle editor={editor} />}
        <EditorContent editor={editor} />
        </div>

        {dialog?.action === "planificateur" && (
          <SchedulerPickerDialog
            onClose={closeDialog}
            onPick={(id) => {
              insertBlocks(editor, dialog.position, [embed(`::scheduler[${id}]::`)]);
              setDialog(null);
            }}
          />
        )}
        {dialog?.action === "scrape" && <ScrapeDialog onClose={closeDialog} onScrape={(url) => void scrape(url, dialog.position)} />}
        <input
          ref={filePicker}
          type="file"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = "";
            if (files.length) void uploadAttachments.current(files, filePosition.current);
          }}
        />
        {attachmentStatus && (
          <p role="status" className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-ink px-3.5 py-2 text-sm text-white shadow-lg">
            {attachmentStatus}
            {!attachmentStatus.startsWith("Envoi") && <button type="button" onClick={() => setAttachmentStatus(null)} aria-label="Fermer" className="cursor-pointer px-1 text-white/70">×</button>}
          </p>
        )}
        {(dialog?.action === "image" || dialog?.action === "files") && (
          <ImageUploadModal documentId={documentId} initialFiles={dialog.files ?? []} onInsert={insertImages} onClose={closeDialog} />
        )}
        {dialog?.action === "image-ia" && <AiImageModal documentId={documentId} onInsert={insertImages} onClose={closeDialog} />}
      </BlocksContext.Provider>
    );
  },
);
TextDocumentEditor.displayName = "TextDocumentEditor";
