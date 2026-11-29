import { DragHandle } from "@tiptap/extension-drag-handle-react";
import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";

// Notion-like handle left of the hovered block: drag it to move the block, "+" to add a line
// below, click the grip for a menu (turn into, duplicate, delete).

type TurnInto = { id: string; label: string; glyph: string; run: (editor: Editor) => void; active: (node: PmNode) => boolean };

const TURN_INTO: TurnInto[] = [
  { id: "text", label: "Texte", glyph: "T", run: (e) => e.chain().clearNodes().setParagraph().run(), active: (n) => n.type.name === "paragraph" },
  { id: "h1", label: "Titre 1", glyph: "H1", run: (e) => e.chain().clearNodes().setHeading({ level: 1 }).run(), active: (n) => n.type.name === "heading" && n.attrs.level === 1 },
  { id: "h2", label: "Titre 2", glyph: "H2", run: (e) => e.chain().clearNodes().setHeading({ level: 2 }).run(), active: (n) => n.type.name === "heading" && n.attrs.level === 2 },
  { id: "h3", label: "Titre 3", glyph: "H3", run: (e) => e.chain().clearNodes().setHeading({ level: 3 }).run(), active: (n) => n.type.name === "heading" && n.attrs.level === 3 },
  { id: "todo", label: "Liste de tâches", glyph: "☐", run: (e) => e.chain().clearNodes().toggleTaskList().run(), active: (n) => n.type.name === "taskList" },
  { id: "bullets", label: "Liste à puces", glyph: "•", run: (e) => e.chain().clearNodes().toggleBulletList().run(), active: (n) => n.type.name === "bulletList" },
  { id: "numbers", label: "Liste numérotée", glyph: "1.", run: (e) => e.chain().clearNodes().toggleOrderedList().run(), active: (n) => n.type.name === "orderedList" },
  { id: "quote", label: "Citation", glyph: "“", run: (e) => e.chain().clearNodes().setBlockquote().run(), active: (n) => n.type.name === "blockquote" },
];

/** Blocks whose text can be turned into another kind of block. */
const TEXT_BLOCKS = new Set(["paragraph", "heading", "bulletList", "orderedList", "taskList", "blockquote"]);

export const BlockHandle = ({ editor }: { editor: Editor }) => {
  const [target, setTarget] = useState<{ node: PmNode; pos: number } | null>(null);
  const [menu, setMenu] = useState<{ node: PmNode; pos: number; top: number; left: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => !menuRef.current?.contains(event.target as Node) && setMenu(null);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setMenu(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  /** Puts the caret inside the block (for "turn into") without scrolling. */
  const selectInside = ({ node, pos }: { node: PmNode; pos: number }) => {
    const { state, view } = editor;
    const inside = Math.min(pos + 1, state.doc.content.size);
    const selection = node.isAtom ? NodeSelection.create(state.doc, pos) : TextSelection.near(state.doc.resolve(inside));
    view.dispatch(state.tr.setSelection(selection));
  };

  const addBelow = () => {
    if (!target) return;
    const after = target.pos + target.node.nodeSize;
    editor.chain().insertContentAt(after, { type: "paragraph" }).setTextSelection(after + 1).run();
    editor.view.focus();
  };

  const run = (action: () => void) => {
    action();
    setMenu(null);
    editor.view.focus();
  };

  return (
    <>
      <DragHandle editor={editor} onNodeChange={({ node, pos }) => setTarget(node ? { node, pos } : null)} className="block-handle">
        <div className="flex items-center gap-0.5">
          <button type="button" onClick={addBelow} aria-label="Ajouter un bloc en dessous" title="Ajouter un bloc en dessous" className="flex h-6 w-5 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-chip hover:text-ink">
            <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button
            type="button"
            onClick={(event) => {
              if (!target) return;
              const rect = event.currentTarget.getBoundingClientRect();
              // Kept on screen: opens upwards near the bottom of the window.
              setMenu({ ...target, left: rect.left, top: rect.bottom + 420 > window.innerHeight ? Math.max(8, rect.top - 424) : rect.bottom + 4 });
            }}
            aria-label="Glisser pour déplacer, cliquer pour les options du bloc"
            title="Glisser pour déplacer · cliquer pour les options"
            data-drag-handle
            className="flex h-6 w-5 cursor-grab items-center justify-center rounded-md text-muted hover:bg-chip hover:text-ink active:cursor-grabbing"
          >
            <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
              <circle cx="5.5" cy="3.5" r="1.2" /><circle cx="10.5" cy="3.5" r="1.2" /><circle cx="5.5" cy="8" r="1.2" /><circle cx="10.5" cy="8" r="1.2" /><circle cx="5.5" cy="12.5" r="1.2" /><circle cx="10.5" cy="12.5" r="1.2" />
            </svg>
          </button>
        </div>
      </DragHandle>
      {menu && (
        <div ref={menuRef} role="menu" aria-label="Options du bloc" style={{ top: menu.top, left: menu.left }} className="fixed z-50 w-56 rounded-[14px] bg-paper p-1.5 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          {TEXT_BLOCKS.has(menu.node.type.name) && (
            <>
              <p className="eyebrow px-2.5 pt-1 pb-1">Transformer en</p>
              {TURN_INTO.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  onClick={() => run(() => {
                    selectInside(menu);
                    item.run(editor);
                  })}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left text-[13px] transition hover:bg-paper-soft ${item.active(menu.node) ? "font-semibold text-ink" : "text-ink-2"}`}
                >
                  <span aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded-md border border-line bg-chip font-mono text-[11px] font-semibold">{item.glyph}</span>
                  {item.label}
                </button>
              ))}
              <div className="my-1 h-px bg-line-soft" />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => editor.chain().insertContentAt(menu.pos + menu.node.nodeSize, menu.node.toJSON()).run())}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left text-[13px] text-ink-2 hover:bg-paper-soft"
          >
            <span aria-hidden="true" className="flex h-6 w-6 items-center justify-center">⧉</span>
            Dupliquer
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => editor.chain().deleteRange({ from: menu.pos, to: menu.pos + menu.node.nodeSize }).run())}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left text-[13px] text-danger-ink hover:bg-danger-tint"
          >
            <span aria-hidden="true" className="flex h-6 w-6 items-center justify-center">✕</span>
            Supprimer
          </button>
        </div>
      )}
    </>
  );
};
