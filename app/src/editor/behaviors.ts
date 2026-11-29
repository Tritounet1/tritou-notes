import { Extension, InputRule, getAttributes, type Editor, type JSONContent } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { isWebUrl, serializeWebLink } from "../utils/webLinks";

// Editing behaviours of text pages on top of the schema: link blocks from URLs, image files,
// "```" for code and Mod-click on links.

/**
 * Inserts blocks at `position`: they replace the empty paragraph the caret is in, or go after
 * the top-level block that contains it. Returns the position right after them.
 */
export const insertBlocks = (editor: Editor, position: number, blocks: JSONContent[]): number => {
  const { doc } = editor.state;
  const $pos = doc.resolve(Math.max(0, Math.min(position, doc.content.size)));
  let from = position;
  let to = position;
  if ($pos.depth >= 1) {
    const top = $pos.node(1);
    const emptyParagraph = $pos.depth === 1 && top.type.name === "paragraph" && top.content.size === 0;
    from = emptyParagraph ? $pos.before(1) : $pos.after(1);
    to = emptyParagraph ? $pos.after(1) : from;
  }
  const sizeBefore = editor.state.doc.content.size;
  editor.chain().insertContentAt({ from, to }, blocks).run();
  const after = from + (editor.state.doc.content.size - sizeBefore) + (to - from);
  // Writing resumes on the line after the blocks (which stay unselected, so typing or pasting
  // does not replace them); a paragraph is added there when there is none.
  if (editor.state.doc.nodeAt(after)?.type.name !== "paragraph") editor.chain().insertContentAt(after, { type: "paragraph" }).run();
  editor.commands.setTextSelection(after + 1);
  editor.view.focus();
  return after;
};

const newLinkBlock = (url: string) => {
  const id = crypto.randomUUID();
  return { id, node: { type: "embedBlock", attrs: { source: serializeWebLink({ id, url, mode: "url" }) } } };
};

interface BehaviorOptions {
  getContext: () => {
    /** A link block was created: open its display options. */
    onLinkBlock: (id: string) => void;
    /** Image files pasted or dropped at `position`. */
    onImageFiles: (files: File[], position: number) => void;
    /** Other files dropped at `position` (attachments). */
    onOtherFiles: (files: File[], position: number) => void;
  };
}

const imageFiles = (files: FileList | null | undefined) => [...(files ?? [])].filter((file) => file.type.startsWith("image/"));

/** The top-level paragraph holding the caret when it contains nothing but a web URL. */
const urlParagraph = (editor: Editor) => {
  const { $from, empty } = editor.state.selection;
  if (!empty || $from.depth !== 1 || $from.parent.type.name !== "paragraph") return null;
  const text = $from.parent.textContent.trim();
  return isWebUrl(text) && $from.parentOffset === $from.parent.content.size ? { url: text, from: $from.before(1), to: $from.after(1) } : null;
};

export const EditorBehaviors = Extension.create<BehaviorOptions>({
  name: "editorBehaviors",

  addOptions() {
    return { getContext: () => ({ onLinkBlock: () => {}, onImageFiles: () => {}, onOtherFiles: () => {} }) };
  },

  addKeyboardShortcuts() {
    return {
      // Enter after a URL alone on its line turns it into a link block (preview, embed…).
      Enter: ({ editor }) => {
        const line = urlParagraph(editor);
        if (!line) return false;
        const { id, node } = newLinkBlock(line.url);
        editor.chain().insertContentAt({ from: line.from, to: line.to }, [node, { type: "paragraph" }]).focus(line.from + 2).run();
        this.options.getContext().onLinkBlock(id);
        return true;
      },
    };
  },

  addInputRules() {
    // "```" (optionally followed by a language) then space or Enter starts a code block.
    return [
      new InputRule({
        find: /^```([\w+#-]*)\s$/,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name !== "paragraph" || $from.parent.textContent.length > match[0].length) return null;
          const codeFence = state.schema.nodes.codeFence.create({ language: match[1] ?? "", focus: true });
          state.tr.replaceWith($from.before(), $from.after(), codeFence);
        },
      }),
    ];
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const { getContext } = this.options;
    return [
      new Plugin({
        key: new PluginKey("editorBehaviors"),
        props: {
          handlePaste: (view, event) => {
            const files = imageFiles(event.clipboardData?.files);
            if (files.length) {
              getContext().onImageFiles(files, view.state.selection.from);
              return true;
            }
            // A URL pasted on an empty line becomes a link block; elsewhere it stays a link.
            const text = event.clipboardData?.getData("text/plain")?.trim() ?? "";
            const { $from, empty } = view.state.selection;
            if (!empty || !isWebUrl(text) || $from.depth !== 1 || $from.parent.type.name !== "paragraph" || $from.parent.content.size > 0) return false;
            const { id, node } = newLinkBlock(text);
            editor.chain().insertContentAt({ from: $from.before(1), to: $from.after(1) }, [node, { type: "paragraph" }]).run();
            const after = view.state.doc.resolve(Math.min($from.before(1) + 2, view.state.doc.content.size));
            view.dispatch(view.state.tr.setSelection(TextSelection.near(after)));
            getContext().onLinkBlock(id);
            return true;
          },
          handleDrop: (view, event) => {
            const all = [...(event.dataTransfer?.files ?? [])];
            if (!all.length) return false;
            const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from;
            event.preventDefault();
            // Images become image blocks; PDFs and other files, attachments.
            const images = imageFiles(event.dataTransfer?.files);
            const others = all.filter((file) => !images.includes(file));
            if (images.length) getContext().onImageFiles(images, position);
            if (others.length) getContext().onOtherFiles(others, position);
            return true;
          },
          // Links open with Cmd/Ctrl-click while editing (a plain click places the caret).
          handleClick: (view, _position, event) => {
            if (!(event.metaKey || event.ctrlKey) || !view.editable) return false;
            const anchor = (event.target as HTMLElement).closest("a");
            const href = anchor?.getAttribute("href") ?? getAttributes(view.state, "link").href;
            if (!href) return false;
            window.open(href, "_blank", "noopener,noreferrer");
            return true;
          },
        },
      }),
    ];
  },
});
