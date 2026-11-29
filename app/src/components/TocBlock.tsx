import type { Editor } from "@tiptap/react";
import { useCallback } from "react";
import { useHeadings } from "../hooks/useHeadings";
import { OutlineList } from "./PageOutline";

// The /sommaire block: the page's headings, kept up to date, each one a link to its place.

export const TocBlock = ({ editor, onDelete }: { editor: Editor; onDelete?: () => void }) => {
  const root = useCallback(() => (editor.isDestroyed ? null : (editor.view.dom as HTMLElement)), [editor]);
  const headings = useHeadings(root);
  return (
    <nav aria-label="Sommaire" className="group my-3 rounded-2xl border border-line bg-paper-soft px-3 py-3" onClick={(event) => event.stopPropagation()}>
      <div className="mb-1 flex items-center justify-between px-2">
        <span className="eyebrow">Sommaire</span>
        {onDelete && <button type="button" onClick={onDelete} className="cursor-pointer text-xs text-muted opacity-0 transition group-hover:opacity-100 hover:text-danger-ink">Retirer</button>}
      </div>
      {headings.length ? <OutlineList headings={headings} /> : <p className="px-2 text-sm text-muted">Ajoutez des titres (# Titre) : ils apparaîtront ici.</p>}
    </nav>
  );
};
