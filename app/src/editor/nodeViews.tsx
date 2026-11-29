import { NodeViewContent, NodeViewWrapper, type Editor, type NodeViewProps } from "@tiptap/react";
import { lazy, Suspense, useContext } from "react";
import { ImageBlock } from "../components/ImageBlock";
import { FileBlock } from "../components/FileBlock";
import { TocBlock } from "../components/TocBlock";
import { parseDocumentFile } from "../utils/documentFiles";
import { SchedulerBlock } from "../components/SchedulerBlock";
import { SubPageBlock } from "../components/SubPageBlock";
import { WebLinkBlock } from "../components/WebLinkBlock";
import { parseDocumentImage, serializeDocumentImage } from "../utils/documentImages";
import { parseWebLink, serializeWebLink } from "../utils/webLinks";
import { BlocksContext } from "./blocksContext";
import { embedKind } from "./markdownNodes";

// React views of the app blocks inside the editor: the same components as before, now edited
// in place. They are atoms: ProseMirror moves, selects and deletes them as a whole.

// CodeMirror is only downloaded when a page shows a code block.
const CodeBlock = lazy(() => import("../components/CodeBlock").then((module) => ({ default: module.CodeBlock })));

/** Resumes writing on the line after a block (a paragraph is added when there is none). */
const focusAfter = (editor: Editor, getPos: NodeViewProps["getPos"], size: number) => {
  const position = getPos();
  if (typeof position !== "number") return;
  const after = position + size;
  if (editor.state.doc.nodeAt(after)?.type.name !== "paragraph") editor.commands.insertContentAt(after, { type: "paragraph" });
  editor.commands.setTextSelection(after + 1);
  // Synchronous focus: the next key typed must not land in the block.
  editor.view.focus();
};

export const EmbedBlockView = ({ node, editor, updateAttributes, deleteNode, selected, getPos }: NodeViewProps) => {
  const context = useContext(BlocksContext);
  const source = String(node.attrs.source ?? "");
  const kind = embedKind(source);
  const editable = editor.isEditable;
  const onDelete = editable ? deleteNode : undefined;

  let content: React.ReactNode = null;
  if (kind === "scheduler") {
    content = <SchedulerBlock schedulerId={Number(source.match(/\d+/)?.[0])} documentId={context.documentId || undefined} onDelete={onDelete} />;
  } else if (kind === "page") {
    const id = Number(source.match(/\d+/)?.[0]);
    content = <SubPageBlock page={context.subPages.find((child) => child.id === id)} onDelete={onDelete} />;
  } else if (kind === "link") {
    const data = parseWebLink(source)!;
    content = (
      <WebLinkBlock
        data={data}
        readOnly={!editable}
        initialOpen={context.pendingLinkId === data.id}
        onChange={(next) => {
          updateAttributes({ source: serializeWebLink(next) });
          // The display was chosen (just after pasting the URL): go on writing below.
          if (context.pendingLinkId === next.id) focusAfter(editor, getPos, node.nodeSize);
          context.onLinkOpened();
        }}
        onDelete={onDelete}
      />
    );
  } else if (kind === "image") {
    const data = parseDocumentImage(source)!;
    content = (
      <ImageBlock
        documentId={context.documentId}
        data={data}
        readOnly={!editable}
        onChange={(next) => updateAttributes({ source: serializeDocumentImage(next) })}
        onDelete={onDelete}
        onExtract={context.onExtract ? (mode) => context.onExtract!({ kind: "image", id: data.id }, mode, getPos()! + node.nodeSize) : undefined}
      />
    );
  } else if (kind === "toc") {
    content = <TocBlock editor={editor} onDelete={onDelete} />;
  } else if (kind === "file") {
    const data = parseDocumentFile(source)!;
    content = (
      <FileBlock
        documentId={context.documentId}
        data={data}
        readOnly={!editable}
        onDelete={onDelete}
        onExtract={context.onExtract ? (mode) => context.onExtract!({ kind: "file", id: data.id }, mode, getPos()! + node.nodeSize) : undefined}
      />
    );
  }

  return (
    <NodeViewWrapper
      className={`embed-block ${selected && editable ? "is-selected" : ""}`}
      contentEditable={false}
      onKeyDown={(event: React.KeyboardEvent) => {
        // Escape in a block's menu (after it closed) goes back to writing below the block.
        if (event.key === "Escape" && editable) focusAfter(editor, getPos, node.nodeSize);
      }}
    >
      {content}
    </NodeViewWrapper>
  );
};

export const CodeFenceView = ({ node, editor, updateAttributes, deleteNode, getPos }: NodeViewProps) => {
  const editable = editor.isEditable;
  /** Escape (or Mod-Enter) leaves the code block and resumes writing below it. */
  const leave = () => focusAfter(editor, getPos, node.nodeSize);
  return (
    <NodeViewWrapper
      className="code-fence"
      contentEditable={false}
      onKeyDown={(event: React.KeyboardEvent) => {
        if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
          event.preventDefault();
          leave();
        }
      }}
    >
      <Suspense fallback={<pre className="my-4 min-h-24 rounded-[14px] bg-code px-5 py-4 font-mono text-[13px] text-code-ink">{String(node.attrs.code ?? "")}</pre>}>
      <CodeBlock
        value={String(node.attrs.code ?? "")}
        language={String(node.attrs.language ?? "")}
        readOnly={!editable}
        autoFocus={Boolean(node.attrs.focus)}
        onFocus={() => node.attrs.focus && updateAttributes({ focus: false })}
        onChange={editable ? (code, language) => updateAttributes({ code, language }) : undefined}
        onDelete={editable ? deleteNode : undefined}
      />
      </Suspense>
    </NodeViewWrapper>
  );
};

const CALLOUT_STYLE: Record<string, { icon: string; label: string }> = {
  NOTE: { icon: "ℹ️", label: "Note" },
  TIP: { icon: "💡", label: "Astuce" },
  IMPORTANT: { icon: "❗", label: "Important" },
  WARNING: { icon: "⚠️", label: "Attention" },
  CAUTION: { icon: "⛔", label: "Danger" },
};

/** Callout: its icon (click to change the kind) and editable content. */
export const CalloutView = ({ node, editor, updateAttributes }: NodeViewProps) => {
  const kind = String(node.attrs.kind ?? "NOTE");
  const style = CALLOUT_STYLE[kind] ?? CALLOUT_STYLE.NOTE;
  const kinds = Object.keys(CALLOUT_STYLE);
  return (
    <NodeViewWrapper className="callout" data-callout={kind}>
      <button
        type="button"
        contentEditable={false}
        disabled={!editor.isEditable}
        onClick={() => updateAttributes({ kind: kinds[(kinds.indexOf(kind) + 1) % kinds.length] })}
        title={editor.isEditable ? `${style.label} · cliquer pour changer` : style.label}
        aria-label={`Encadré ${style.label}${editor.isEditable ? " : changer le type" : ""}`}
        className="callout-icon"
      >
        {style.icon}
      </button>
      <NodeViewContent className="callout-content" />
    </NodeViewWrapper>
  );
};

/** Toggle: a chevron that folds the content, and an editable title. */
export const ToggleView = ({ node, editor, updateAttributes }: NodeViewProps) => {
  const open = Boolean(node.attrs.open);
  return (
    <NodeViewWrapper className="toggle" data-open={open ? "true" : "false"}>
      <div className="toggle-summary" contentEditable={false}>
        <button
          type="button"
          onClick={() => updateAttributes({ open: !open })}
          aria-expanded={open}
          aria-label={open ? "Replier" : "Déplier"}
          className="toggle-chevron"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
        </button>
        {editor.isEditable ? (
          <input
            value={String(node.attrs.summary ?? "")}
            onChange={(event) => updateAttributes({ summary: event.target.value })}
            placeholder="Titre de la section"
            aria-label="Titre de la section repliable"
            className="toggle-title"
          />
        ) : (
          <span className="toggle-title">{String(node.attrs.summary ?? "") || "Section"}</span>
        )}
      </div>
      <NodeViewContent className="toggle-content" />
    </NodeViewWrapper>
  );
};
