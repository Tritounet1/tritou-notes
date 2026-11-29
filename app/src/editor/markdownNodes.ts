import { Extension, Node } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { Markdown } from "@tiptap/markdown";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import StarterKit from "@tiptap/starter-kit";
import { parseDocumentImage } from "../utils/documentImages";
import { parseWebLink } from "../utils/webLinks";

// The document schema of text pages and its Markdown mapping. Pages stay stored as Markdown
// (the assistant, the MCP server, search and history all read it); the editor only changes
// how they are edited. Special blocks keep their exact source line.

type EmbedKind = "scheduler" | "page" | "link" | "image";

const EMBED_LINE = /^(::(scheduler|page)\[\d+\]::|::(link|image)\[[^\r\n]*?\]::)[ \t]*(?:\r?\n|$)/;

/** The kind of a special block line, or null when the line is not a valid block. */
export const embedKind = (source: string): EmbedKind | null => {
  const match = source.match(/^::(scheduler|page|link|image)\[/);
  if (!match) return null;
  const kind = match[1] as EmbedKind;
  if (kind === "link") return parseWebLink(source) ? kind : null;
  if (kind === "image") return parseDocumentImage(source) ? kind : null;
  return /^::(scheduler|page)\[\d+\]::$/.test(source) ? kind : null;
};

/** `::scheduler[1]::`, `::page[2]::`, `::link[…]::`, `::image[…]::` on a line of their own. */
export const EmbedBlock = Node.create({
  name: "embedBlock",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return { source: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "div[data-embed]", getAttrs: (element) => ({ source: (element as HTMLElement).getAttribute("data-embed") ?? "" }) }];
  },
  renderHTML({ node }) {
    return ["div", { "data-embed": node.attrs.source }];
  },
  markdownTokenName: "embedBlock",
  markdownTokenizer: {
    name: "embedBlock",
    level: "block",
    // Only at the start of a line: a block never interrupts a paragraph in the middle of a line.
    start: (src: string) => {
      const match = /(?:^|\n)::(?:scheduler|page|link|image)\[/.exec(src);
      return match ? match.index + (match[0].startsWith("\n") ? 1 : 0) : -1;
    },
    tokenize: (src: string) => {
      const match = src.match(EMBED_LINE);
      if (!match || !embedKind(match[1])) return undefined;
      return { type: "embedBlock", raw: match[0], source: match[1] };
    },
  },
  parseMarkdown: (token) => ({ type: "embedBlock", attrs: { source: token.source } }),
  renderMarkdown: (node) => String(node.attrs?.source ?? ""),
});

/** The shortest fence that no line of `code` can close. */
const fenceFor = (code: string) => {
  const longest = Math.max(2, ...[...code.matchAll(/^ {0,3}(`{3,})/gm)].map((match) => match[1].length));
  return "`".repeat(longest + 1);
};

/** Fenced code, edited with CodeMirror (atom: the code lives in its attributes). */
export const CodeFence = Node.create({
  name: "codeFence",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    // `focus` is editor-only (never written to Markdown): a code block just inserted takes the focus.
    return { language: { default: "" }, code: { default: "" }, focus: { default: false, rendered: false } };
  },
  parseHTML() {
    return [{ tag: "pre", getAttrs: (element) => ({ code: (element as HTMLElement).textContent ?? "" }) }];
  },
  renderHTML({ node }) {
    return ["pre", { "data-language": node.attrs.language }, ["code", {}, node.attrs.code]];
  },
  markdownTokenName: "code",
  parseMarkdown: (token) => ({ type: "codeFence", attrs: { language: (token.lang ?? "").trim().split(/\s+/)[0] ?? "", code: token.text ?? "" } }),
  renderMarkdown: (node) => {
    const code = String(node.attrs?.code ?? "");
    const fence = fenceFor(code);
    return `${fence}${node.attrs?.language ?? ""}\n${code}${code ? "\n" : ""}${fence}`;
  },
});

/**
 * Text is HTML-encoded by the Markdown serializer ("Tom & Jerry" → "Tom &amp; Jerry"). Keep the
 * characters readable (pages are also read by the assistant and searched) where they cannot
 * start an entity or a tag; code is never touched (the serializer returns it unchanged).
 */
const readableEntities = (encoded: string, original: string) =>
  encoded === original
    ? encoded
    : encoded
        .replace(/&amp;(?!#\d+;|#x[0-9a-f]+;|[a-z][a-z0-9]*;)/gi, "&")
        .replace(/&lt;(?![a-z/!?])/gi, "<")
        .replace(/(?<!^)&gt;/g, ">");

const MarkdownTextEscaping = Extension.create({
  name: "markdownTextEscaping",
  onBeforeCreate() {
    const manager = this.editor.markdown as unknown as { encodeTextForMarkdown?: (text: string, ...rest: unknown[]) => string } | undefined;
    const encode = manager?.encodeTextForMarkdown;
    if (!manager || !encode) return;
    manager.encodeTextForMarkdown = function (text: string, ...rest: unknown[]) {
      return readableEntities(encode.call(this, text, ...rest), text);
    };
  },
});

/** Everything a text page can contain, with its Markdown mapping. */
export const markdownExtensions = () => [
  // No underline: Markdown has none (it would be stored as <u> HTML).
  StarterKit.configure({ codeBlock: false, underline: false, link: { openOnClick: false, autolink: true, defaultProtocol: "https" } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({ table: { resizable: false } }),
  Image.configure({ inline: false }),
  EmbedBlock,
  CodeFence,
  Markdown.configure({ markedOptions: { gfm: true } }),
  MarkdownTextEscaping,
];
