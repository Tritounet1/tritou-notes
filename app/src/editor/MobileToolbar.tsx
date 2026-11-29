import type { Editor } from "@tiptap/react";
import { useEffect, useState, type ReactNode } from "react";

// Touch screens: while the page is being edited, a toolbar sits right above the on-screen
// keyboard (blocks, headings, lists, indentation, formatting, undo), instead of the format
// bubble shown on a selection, which phones cover with their own menu.

const Key = ({ label, active, disabled, onPress, children }: { label: string; active?: boolean; disabled?: boolean; onPress: () => void; children: ReactNode }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    aria-pressed={active}
    disabled={disabled}
    // Keeps the editor focused (and the keyboard open).
    onMouseDown={(event) => event.preventDefault()}
    onTouchStart={(event) => event.preventDefault()}
    onTouchEnd={(event) => {
      event.preventDefault();
      if (!disabled) onPress();
    }}
    onClick={onPress}
    className={`flex h-10 min-w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl px-2 text-[14px] transition disabled:opacity-35 ${active ? "bg-ink text-neon" : "text-ink-2 active:bg-chip"}`}
  >
    {children}
  </button>
);

const Svg = ({ d }: { d: string }) => (
  <svg aria-hidden="true" className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

export const MobileToolbar = ({ editor, onComment, onAi }: { editor: Editor; onComment?: () => void; onAi?: () => void }) => {
  const [focused, setFocused] = useState(editor.isFocused);
  const [, rerender] = useState(0);
  // Distance between the bottom of the layout viewport and of the visual one (the keyboard).
  const [keyboard, setKeyboard] = useState(0);

  useEffect(() => {
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const onFocus = () => {
      clearTimeout(blurTimer);
      setFocused(true);
    };
    // A tap on the toolbar blurs for an instant: the toolbar stays.
    const onBlur = () => {
      blurTimer = setTimeout(() => setFocused(editor.isFocused), 150);
    };
    const onUpdate = () => rerender((n) => n + 1);
    editor.on("focus", onFocus);
    editor.on("blur", onBlur);
    editor.on("selectionUpdate", onUpdate);
    editor.on("transaction", onUpdate);
    return () => {
      clearTimeout(blurTimer);
      editor.off("focus", onFocus);
      editor.off("blur", onBlur);
      editor.off("selectionUpdate", onUpdate);
      editor.off("transaction", onUpdate);
    };
  }, [editor]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const place = () => setKeyboard(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    place();
    viewport.addEventListener("resize", place);
    viewport.addEventListener("scroll", place);
    return () => {
      viewport.removeEventListener("resize", place);
      viewport.removeEventListener("scroll", place);
    };
  }, []);

  // The bottom tab bar steps aside while editing.
  useEffect(() => {
    document.body.classList.toggle("editor-keyboard", focused);
    return () => document.body.classList.remove("editor-keyboard");
  }, [focused]);

  if (!focused || !editor.isEditable) return null;
  const chain = () => editor.chain().focus();
  const inList = editor.isActive("listItem") || editor.isActive("taskItem");
  const listItem = editor.isActive("taskItem") ? "taskItem" : "listItem";
  const hasSelection = !editor.state.selection.empty;

  return (
    <div role="toolbar" aria-label="Mise en forme" style={{ bottom: keyboard }} className="fixed inset-x-0 z-40 flex items-center gap-0.5 overflow-x-auto border-t border-line bg-paper/95 px-1.5 py-1 shadow-[0_-8px_24px_-16px_rgba(28,27,25,0.35)] backdrop-blur">
      <Key label="Insérer un bloc" onPress={() => chain().insertContent("/").run()}>
        <span className="text-lg font-semibold leading-none">+</span>
      </Key>
      <Key label="Titre 1" active={editor.isActive("heading", { level: 1 })} onPress={() => chain().toggleHeading({ level: 1 }).run()}>H1</Key>
      <Key label="Titre 2" active={editor.isActive("heading", { level: 2 })} onPress={() => chain().toggleHeading({ level: 2 }).run()}>H2</Key>
      <Key label="Liste à puces" active={editor.isActive("bulletList")} onPress={() => chain().toggleBulletList().run()}>
        <Svg d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
      </Key>
      <Key label="Liste de tâches" active={editor.isActive("taskList")} onPress={() => chain().toggleTaskList().run()}>
        <Svg d="M4 5h4v4H4zM4 15h4v4H4zM11 7h9M11 17h9" />
      </Key>
      <Key label="Désindenter" disabled={!inList} onPress={() => chain().liftListItem(listItem).run()}>
        <Svg d="M20 6H9M20 12h-7M20 18H9M7 9l-3 3 3 3" />
      </Key>
      <Key label="Indenter" disabled={!inList} onPress={() => chain().sinkListItem(listItem).run()}>
        <Svg d="M20 6H9M20 12h-7M20 18H9M4 9l3 3-3 3" />
      </Key>
      <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-line" />
      <Key label="Gras" active={editor.isActive("bold")} onPress={() => chain().toggleBold().run()}><b>B</b></Key>
      <Key label="Italique" active={editor.isActive("italic")} onPress={() => chain().toggleItalic().run()}><i className="font-serif">I</i></Key>
      <Key label="Code" active={editor.isActive("code")} onPress={() => chain().toggleCode().run()}><span className="font-mono text-xs">{"</>"}</span></Key>
      {onAi && <Key label="Actions IA sur la sélection" disabled={!hasSelection} onPress={onAi}><span className="text-xs font-semibold">✨ IA</span></Key>}
      {onComment && <Key label="Commenter la sélection" disabled={!hasSelection} onPress={onComment}><Svg d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z" /></Key>}
      <span aria-hidden="true" className="mx-0.5 h-6 w-px shrink-0 bg-line" />
      <Key label="Annuler" disabled={!editor.can().undo()} onPress={() => chain().undo().run()}><Svg d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" /></Key>
      <Key label="Rétablir" disabled={!editor.can().redo()} onPress={() => chain().redo().run()}><Svg d="m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3" /></Key>
      <Key label="Fermer le clavier" onPress={() => editor.commands.blur()}><Svg d="m6 9 6 6 6-6" /></Key>
    </div>
  );
};
