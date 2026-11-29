import { prisma } from "../config/prismaClient";
import { todosOf } from "../utils/todos";
import { databaseText, parseDatabase } from "../utils/database";

// Full-text search across pages: titles, Markdown text, to-do tasks and spreadsheet cells, with
// a readable excerpt around the match (not the raw JSON of lists and sheets).

const MAX_RESULTS = 20;
const CONTEXT = 60;

/** What a reader sees of a page, as plain text. */
export const searchableText = (type: string, text: string) => {
  if (type === "TODO") return todosOf(text).map((todo) => [todo.title, todo.description].filter(Boolean).join(" — ")).join("\n");
  if (type === "DATABASE") return databaseText(parseDatabase(text));
  if (type === "EXCEL") {
    try {
      const cells = JSON.parse(text || "{}") as Record<string, { value?: string; formula?: string }>;
      return Object.entries(cells)
        .filter(([key]) => /^[A-Z]+\d+$/.test(key))
        .map(([key, cell]) => `${key} : ${cell?.value || cell?.formula || ""}`)
        .join("\n");
    } catch {
      return "";
    }
  }
  // Markdown: special blocks and link targets are not content.
  return text
    .replace(/^::(scheduler|page|link|image|file|toc)\[.*\]::\s*$/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|]+/g, " ");
};

const fold = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export interface SearchHit {
  id: number;
  title: string;
  type: string;
  icon: string | null;
  /** Text around the match, with its position in `excerpt`. */
  excerpt: string | null;
  match: [number, number] | null;
  inTitle: boolean;
}

export const searchPages = async (query: string): Promise<SearchHit[]> => {
  const needle = query.trim();
  if (needle.length < 2) return [];
  const pages = await prisma.document.findMany({
    where: { deleted_at: null, OR: [{ title: { contains: needle, mode: "insensitive" } }, { text: { contains: needle, mode: "insensitive" } }] },
    select: { id: true, title: true, type: true, icon: true, text: true },
    orderBy: { last_update: "desc" },
    take: 100,
  });
  const folded = fold(needle);
  const hits: SearchHit[] = [];
  for (const page of pages) {
    const inTitle = fold(page.title).includes(folded);
    // One line per task / cell / paragraph, joined with a visible separator.
    const plain = searchableText(page.type, page.text)
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" · ");
    // NFD keeps the indexes of Latin text aligned between the folded and the original string.
    const at = fold(plain).indexOf(folded);
    // A match only in JSON keys or block syntax is not a match.
    if (at < 0 && !inTitle) continue;
    let excerpt: string | null = null;
    let match: [number, number] | null = null;
    if (at >= 0) {
      const start = Math.max(0, at - CONTEXT);
      const end = Math.min(plain.length, at + needle.length + CONTEXT);
      excerpt = `${start > 0 ? "…" : ""}${plain.slice(start, end)}${end < plain.length ? "…" : ""}`;
      const offset = at - start + (start > 0 ? 1 : 0);
      match = [offset, offset + needle.length];
    }
    hits.push({ id: page.id, title: page.title, type: page.type, icon: page.icon, excerpt, match, inTitle });
    if (hits.length >= MAX_RESULTS) break;
  }
  // Title matches first.
  return hits.sort((a, b) => Number(b.inTitle) - Number(a.inTitle));
};
