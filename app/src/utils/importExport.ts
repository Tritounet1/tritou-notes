import { parseDocumentImage } from "./documentImages";
import { parseDocumentFile } from "./documentFiles";
import { sheetEvaluator } from "./formulas";
import { cellText, parseDatabase } from "./database";
import { parseWebLink } from "./webLinks";

// Pages to files (Markdown, CSV) and files to pages (Markdown, a Notion export, CSV).

// ---- Export ----

/** A text page as portable Markdown: the app's own blocks become links or notes. */
export const exportMarkdown = (title: string, text: string, pageTitles: Map<number, string>, origin: string, attachments?: { documentId: number; apiOrigin: string }) => {
  const body = text
    .split("\n")
    .map((line) => {
      // The table of contents becomes a list of links to the headings (GitHub anchors).
      if (line.trim() === "::toc[]::") {
        const headings = [...text.matchAll(/^(#{1,3})\s+(.+?)\s*$/gm)];
        return headings.map(([, hashes, title]) => `${"  ".repeat(hashes.length - 1)}- [${title}](#${title.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-")})`).join("\n");
      }
      const page = line.match(/^::page\[(\d+)\]::\s*$/);
      if (page) return `[${pageTitles.get(Number(page[1])) ?? "Sous-page"}](${origin}/document/${page[1]})`;
      const scheduler = line.match(/^::scheduler\[(\d+)\]::\s*$/);
      if (scheduler) return `> Données live du planificateur #${scheduler[1]} : ${origin}/scraping-scheduler/${scheduler[1]}`;
      if (/^::link\[/.test(line.trim())) {
        const link = parseWebLink(line.trim());
        if (link) return `[${link.title ?? link.url}](${link.url})`;
      }
      if (/^::file\[/.test(line.trim())) {
        const file = parseDocumentFile(line.trim());
        if (file) return attachments ? `📎 [${file.name}](${attachments.apiOrigin}/api/documents/${attachments.documentId}/files/${file.id}?download)` : `📎 ${file.name}`;
      }
      if (/^::image\[/.test(line.trim())) {
        const image = parseDocumentImage(line.trim());
        if (image) return `*(image${image.caption ? ` : ${image.caption}` : ""})*`;
      }
      // Links to other pages become absolute.
      return line.replace(/\]\(\/document\/(\d+)\)/g, `](${origin}/document/$1)`);
    })
    .join("\n");
  return `# ${title || "Sans titre"}\n\n${body}\n`;
};

/** A to-do page as a Markdown checklist (sub-tasks and notes indented under their task). */
export const todosToMarkdown = (title: string, data: string) => {
  let todos: { id?: string; title: string; description?: string; completed?: boolean; due?: string; parentId?: string }[] = [];
  try {
    todos = JSON.parse(data || "{}").todos ?? [];
  } catch {
    // Unreadable: an empty list.
  }
  const line = (todo: (typeof todos)[number], indent: string) =>
    `${indent}- [${todo.completed ? "x" : " "}] ${todo.title}${todo.due ? ` (échéance ${todo.due.replace("T", " ")})` : ""}${todo.description ? `\n${indent}  ${todo.description.replace(/\n/g, `\n${indent}  `)}` : ""}`;
  const ids = new Set(todos.map((todo) => todo.id));
  const lines = todos
    .filter((todo) => !(todo.parentId && ids.has(todo.parentId)))
    .flatMap((todo) => [line(todo, ""), ...todos.filter((child) => child.parentId && child.parentId === todo.id).map((child) => line(child, "  "))]);
  return `# ${title || "Sans titre"}\n\n${lines.join("\n")}\n`;
};

const columnLabel = (index: number) => {
  let label = "";
  for (let i = index; i >= 0; i = Math.floor(i / 26) - 1) label = String.fromCharCode(65 + (i % 26)) + label;
  return label;
};

const csvField = (value: string) => (/[",;\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** A spreadsheet's values as CSV (formulas exported as their result). */
export const cellsToCsv = (data: string) => {
  let cells: Record<string, { value?: string; formula?: string }> = {};
  try {
    cells = JSON.parse(data || "{}");
  } catch {
    // Unreadable: an empty sheet.
  }
  const positions = Object.keys(cells).map((key) => key.match(/^([A-Z]+)(\d+)$/)).filter((match): match is RegExpMatchArray => Boolean(match));
  const colIndex = (letters: string) => [...letters].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;
  const rows = Math.max(0, ...positions.map((match) => Number(match[2])));
  const cols = Math.max(0, ...positions.map((match) => colIndex(match[1]) + 1));
  const shown = sheetEvaluator(cells);
  const lines: string[] = [];
  for (let row = 1; row <= rows; row++) {
    const fields: string[] = [];
    for (let col = 0; col < cols; col++) fields.push(csvField(shown(`${columnLabel(col)}${row}`)));
    lines.push(fields.join(","));
  }
  return lines.join("\n") + "\n";
};

/** A database page as CSV: a header row with the column names, then its rows. */
export const databaseToCsv = (data: string) => {
  const db = parseDatabase(data);
  const lines = [db.columns.map((column) => csvField(column.name)), ...db.rows.map((row) => db.columns.map((column) => csvField(cellText(row.cells[column.id]))))];
  return lines.map((line) => line.join(",")).join("\n") + "\n";
};

// ---- Import ----

/** CSV rows (comma, semicolon or tab, quoted fields, newlines in quotes). */
export const parseCsv = (text: string): string[][] => {
  const source = text.replace(/^\uFEFF/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] ?? "";
  // The most frequent of tab, semicolon and comma on the first line.
  const separator = ["\t", ";", ","].reduce((best, candidate) => (firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best));
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
};

/** CSV rows as spreadsheet cells (the sheet's 50 × 26 grid at most). */
export const csvToCells = (rows: string[][], maxRows = 50, maxCols = 26) => {
  const cells: Record<string, { value: string }> = {};
  rows.slice(0, maxRows).forEach((cells_, row) =>
    cells_.slice(0, maxCols).forEach((value, col) => {
      if (value.trim()) cells[`${columnLabel(col)}${row + 1}`] = { value: value.trim() };
    }),
  );
  return cells;
};

/** "Projet a1b2…(32 hex).md" → "Projet" (Notion appends the page id to names). */
export const notionName = (fileName: string) =>
  decodeURIComponent(fileName.split("/").pop() ?? fileName)
    .replace(/\.(md|markdown|txt|csv)$/i, "")
    .replace(/\s+[0-9a-f]{32}$/i, "")
    .replace(/\s+[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, "")
    .trim();

export interface ImportFile {
  path: string;
  kind: "markdown" | "csv";
  content: string;
}

export interface ImportNode extends ImportFile {
  title: string;
  /** Path of the parent page's file, null at the top. */
  parent: string | null;
}

const dirname = (path: string) => path.split("/").slice(0, -1).join("/");
const withoutExtension = (path: string) => path.replace(/\.[^./]+$/, "");

/**
 * Pages to create from the files of an export, parents first. In a Notion export the
 * sub-pages of "A id.md" sit in the folder "A id/", so a file's parent is the page named
 * like its folder.
 */
export const planImport = (files: ImportFile[]): ImportNode[] => {
  const pages = new Map(files.filter((file) => file.kind === "markdown").map((file) => [withoutExtension(file.path), file.path]));
  const nodes = files.map((file) => {
    let parent: string | null = null;
    for (let dir = dirname(file.path); dir && !parent; dir = dirname(dir)) parent = pages.get(dir) ?? null;
    let title = notionName(file.path);
    let content = file.content;
    if (file.kind === "markdown") {
      // The first "# Title" line is the page title.
      const heading = content.match(/^\uFEFF?#\s+(.+?)\s*(?:\r?\n|$)/);
      if (heading) {
        title = heading[1].trim();
        content = content.slice(heading[0].length).replace(/^\s*\n/, "");
      }
    }
    return { ...file, content, title: title || "Sans titre", parent };
  });
  const depth = (node: ImportNode): number => (node.parent ? 1 + depth(nodes.find((other) => other.path === node.parent)!) : 0);
  return nodes.sort((a, b) => depth(a) - depth(b) || a.path.localeCompare(b.path));
};

/** Resolves a relative link of `from` (URL-encoded, "./" and "../" allowed) to a file path. */
export const resolvePath = (from: string, link: string) => {
  const parts = dirname(from) ? dirname(from).split("/") : [];
  for (const segment of decodeURIComponent(link.split(/[?#]/)[0]).split("/")) {
    if (segment === "..") parts.pop();
    else if (segment && segment !== ".") parts.push(segment);
  }
  return parts.join("/");
};

/**
 * Links between imported files become links to the new pages; images found in the export are
 * handed to `image` (which returns the Markdown to put instead, or null to keep a note).
 */
export const rewriteImported = (node: ImportNode, ids: Map<string, number>, image: (path: string, alt: string) => string | null) =>
  node.content
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (match, alt: string, href: string) => {
      if (/^https?:/i.test(href)) return match;
      return image(resolvePath(node.path, href), alt) ?? `*(image non importée : ${alt || href})*`;
    })
    .replace(/\[([^\]]*)\]\(([^)\s]+\.(?:md|csv))\)/gi, (match, text: string, href: string) => {
      if (/^https?:/i.test(href)) return match;
      const id = ids.get(resolvePath(node.path, href));
      return id ? `[${text}](/document/${id})` : text;
    });
