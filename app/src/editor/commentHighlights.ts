import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

// Highlights the passages that open comment threads quote. Pages stay plain Markdown: a passage
// is found again by its text (first occurrence, inside one block).

export interface CommentAnchor {
  id: number;
  quote: string;
}

interface Options {
  getAnchors: () => { anchors: CommentAnchor[]; active: number | null };
  onOpen: (id: number) => void;
}

export const commentHighlightsKey = new PluginKey<DecorationSet>("commentHighlights");

/** Where `quote` (its first line) sits in the document, or null. */
export const findQuote = (doc: PMNode, quote: string): { from: number; to: number } | null => {
  const needle = quote.split("\n").map((line) => line.trim()).find(Boolean);
  if (!needle) return null;
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, position) => {
    if (found) return false;
    if (!node.isTextblock) return true;
    // Text of the block with the document position of each character.
    let text = "";
    const positions: number[] = [];
    node.forEach((child, offset) => {
      if (!child.isText) return;
      for (let i = 0; i < child.text!.length; i++) positions.push(position + 1 + offset + i);
      text += child.text;
    });
    const at = text.indexOf(needle);
    if (at >= 0) found = { from: positions[at], to: positions[at + needle.length - 1] + 1 };
    return false;
  });
  return found;
};

const build = (doc: PMNode, anchors: CommentAnchor[], active: number | null) =>
  DecorationSet.create(
    doc,
    anchors.flatMap((anchor) => {
      const range = findQuote(doc, anchor.quote);
      return range ? [Decoration.inline(range.from, range.to, { class: `comment-highlight${anchor.id === active ? " is-active" : ""}`, "data-comment-id": String(anchor.id) })] : [];
    }),
  );

export const CommentHighlights = Extension.create<Options>({
  name: "commentHighlights",
  addOptions: () => ({ getAnchors: () => ({ anchors: [], active: null }), onOpen: () => {} }),
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin<DecorationSet>({
        key: commentHighlightsKey,
        state: {
          init: (_, state) => {
            const { anchors, active } = options.getAnchors();
            return build(state.doc, anchors, active);
          },
          apply: (tr, previous, _old, state) => {
            // Rebuilt when the text changes or the threads change (meta "refresh").
            if (!tr.docChanged && !tr.getMeta(commentHighlightsKey)) return previous;
            const { anchors, active } = options.getAnchors();
            return build(state.doc, anchors, active);
          },
        },
        props: {
          decorations: (state) => commentHighlightsKey.getState(state),
          handleClick: (_view, _pos, event) => {
            const target = (event.target as HTMLElement).closest?.("[data-comment-id]");
            if (!target) return false;
            options.onOpen(Number(target.getAttribute("data-comment-id")));
            return false;
          },
        },
      }),
    ];
  },
});
