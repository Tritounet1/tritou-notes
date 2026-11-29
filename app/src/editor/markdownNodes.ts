import { Extension, Node, type JSONContent, type MarkdownRendererHelpers } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { Markdown } from "@tiptap/markdown";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import StarterKit from "@tiptap/starter-kit";
import { parseDocumentImage } from "../utils/documentImages";
import { parseDocumentFile } from "../utils/documentFiles";
import { parseWebLink } from "../utils/webLinks";

// The document schema of text pages and its Markdown mapping. Pages stay stored as Markdown
// (the assistant, the MCP server, search and history all read it); the editor only changes
// how they are edited. Special blocks keep their exact source line.

type EmbedKind = "scheduler" | "page" | "link" | "image" | "file" | "toc";

const EMBED_LINE = /^(::(scheduler|page)\[\d+\]::|::toc\[\]::|::(link|image|file)\[[^\r\n]*?\]::)[ \t]*(?:\r?\n|$)/;

/** The kind of a special block line, or null when the line is not a valid block. */
export const embedKind = (source: string): EmbedKind | null => {
  if (source === "::toc[]::") return "toc";
  const match = source.match(/^::(scheduler|page|link|image|file)\[/);
  if (!match) return null;
  const kind = match[1] as EmbedKind;
  if (kind === "link") return parseWebLink(source) ? kind : null;
  if (kind === "image") return parseDocumentImage(source) ? kind : null;
  if (kind === "file") return parseDocumentFile(source) ? kind : null;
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
      const match = /(?:^|\n)::(?:scheduler|page|link|image|file|toc)\[/.exec(src);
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

/** Children rendered as Markdown, each prefixed like a blockquote ("> "). */
const quoted = (node: JSONContent, h: MarkdownRendererHelpers) =>
  (node.content ?? [])
    .map((child, index) => (h.renderChild?.(child, index) ?? h.renderChildren([child])).split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n"))
    .join("\n>\n");

export const CALLOUT_KINDS = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"] as const;

/**
 * Callout, stored as a GitHub alert (readable as a quote anywhere else):
 * > [!TIP]
 * > Text
 */
export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return { kind: { default: "NOTE" } };
  },
  parseHTML() {
    return [{ tag: "div[data-callout]", getAttrs: (element) => ({ kind: (element as HTMLElement).getAttribute("data-callout") ?? "NOTE" }) }];
  },
  renderHTML({ node }) {
    return ["div", { "data-callout": node.attrs.kind, class: "callout" }, 0];
  },
  markdownTokenName: "callout",
  markdownTokenizer: {
    name: "callout",
    level: "block",
    start: (src: string) => {
      const match = /(?:^|\n)> ?\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.exec(src);
      return match ? match.index + (match[0].startsWith("\n") ? 1 : 0) : -1;
    },
    tokenize: (src: string, _tokens, lexer) => {
      const match = /^> ?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)((?:>[^\n]*(?:\r?\n|$))*)/i.exec(src);
      if (!match) return undefined;
      const inner = match[2].split(/\r?\n/).map((line) => line.replace(/^> ?/, "")).join("\n").trim();
      return { type: "callout", raw: match[0], kind: match[1].toUpperCase(), tokens: lexer.blockTokens(inner || " ") };
    },
  },
  parseMarkdown: (token, helpers) => {
    const content = (helpers.parseBlockChildren ?? helpers.parseChildren)(token.tokens ?? []);
    return { type: "callout", attrs: { kind: token.kind }, content: content.length ? content : [{ type: "paragraph" }] };
  },
  renderMarkdown: (node, h) => `> [!${node.attrs?.kind ?? "NOTE"}]\n${quoted(node, h)}`,
});

const escapeHtml = (text: string) => text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const unescapeHtml = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * Toggle (collapsible section), stored as HTML details (shown as such by GitHub and others):
 * <details open>
 * <summary>Title</summary>
 *
 * Content
 *
 * </details>
 */
export const Toggle = Node.create({
  name: "toggle",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return { summary: { default: "" }, open: { default: true } };
  },
  parseHTML() {
    return [{ tag: "details", getAttrs: (element) => ({ summary: (element as HTMLElement).querySelector("summary")?.textContent ?? "", open: (element as HTMLElement).hasAttribute("open") }) }];
  },
  renderHTML({ node }) {
    return ["details", { ...(node.attrs.open && { open: "" }) }, ["summary", {}, node.attrs.summary], ["div", {}, 0]];
  },
  markdownTokenName: "toggle",
  markdownTokenizer: {
    name: "toggle",
    level: "block",
    start: (src: string) => {
      const match = /(?:^|\n)<details/.exec(src);
      return match ? match.index + (match[0].startsWith("\n") ? 1 : 0) : -1;
    },
    tokenize: (src: string, _tokens, lexer) => {
      // No nested toggles: the first </details> closes the section.
      const match = /^<details( open)?>[ \t]*\r?\n?<summary>([\s\S]*?)<\/summary>[ \t]*\r?\n([\s\S]*?)\r?\n?<\/details>[ \t]*(?:\r?\n|$)/.exec(src);
      if (!match) return undefined;
      return { type: "toggle", raw: match[0], open: Boolean(match[1]), summary: unescapeHtml(match[2].trim()), tokens: lexer.blockTokens(match[3].trim() || " ") };
    },
  },
  parseMarkdown: (token, helpers) => {
    const content = (helpers.parseBlockChildren ?? helpers.parseChildren)(token.tokens ?? []);
    return { type: "toggle", attrs: { summary: token.summary, open: token.open }, content: content.length ? content : [{ type: "paragraph" }] };
  },
  renderMarkdown: (node, h) =>
    `<details${node.attrs?.open ? " open" : ""}>\n<summary>${escapeHtml(String(node.attrs?.summary ?? ""))}</summary>\n\n${h.renderChildren(node.content ?? [], "\n\n").trim()}\n\n</details>`,
});

/** Everything a text page can contain, with its Markdown mapping. */
export const markdownExtensions = ({ collaborative = false } = {}) => [
  // No underline: Markdown has none (it would be stored as <u> HTML). With real-time editing,
  // undo / redo come from the Collaboration extension (only one's own changes are undone).
  StarterKit.configure({ codeBlock: false, underline: false, link: { openOnClick: false, autolink: true, defaultProtocol: "https" }, ...(collaborative && { undoRedo: false }) }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({ table: { resizable: false } }),
  Image.configure({ inline: false }),
  EmbedBlock,
  CodeFence,
  Callout,
  Toggle,
  Markdown.configure({ markedOptions: { gfm: true } }),
  MarkdownTextEscaping,
];
