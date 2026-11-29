import { apiFetch } from "../../api";

// "@" in the assistant's composer: pages to give as context with the message.

export interface MentionedPage {
  id: number;
  title: string;
  type: "TEXT" | "EXCEL" | "TODO" | "DATABASE";
}

export const MAX_MENTIONS = 5;

let pagesRequest: Promise<MentionedPage[]> | null = null;
/** The workspace's pages (loaded once, at the first "@"). */
export const loadPages = () => {
  pagesRequest ??= apiFetch("/api/documents")
    .then((res) => (res.ok ? res.json() : []))
    .catch(() => {
      pagesRequest = null;
      return [];
    });
  return pagesRequest;
};

/** The "@query" being typed right before the caret, or null. */
export const mentionAt = (text: string, caret: number): { start: number; query: string } | null => {
  const match = /(^|\s)@([^\s@]{0,40})$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[2].length - 1, query: match[2] } : null;
};

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Pages matching the query (title words, accents ignored), the ones already chosen left out. */
export const matchPages = (pages: MentionedPage[], query: string, chosen: MentionedPage[]) => {
  const q = fold(query);
  return pages
    .filter((page) => !chosen.some((other) => other.id === page.id))
    .filter((page) => !q || fold(page.title || "Sans titre").split(/\s+/).some((word) => word.startsWith(q)) || fold(page.title).includes(q))
    .slice(0, 8);
};
