import { httpError } from "./httpError";

// Scraper pagination settings: the "next page" link and how many pages to follow.

export const MAX_PAGES = 20;

export const parsePagination = (input: { next_page_selector?: unknown; max_pages?: unknown }) => {
  const data: { next_page_selector?: string | null; max_pages?: number } = {};
  if (input.next_page_selector !== undefined) {
    const selector = typeof input.next_page_selector === "string" ? input.next_page_selector.trim() : "";
    if (selector.length > 300) throw httpError("Sélecteur de page suivante trop long.");
    data.next_page_selector = selector || null;
  }
  if (input.max_pages !== undefined) {
    const pages = Math.trunc(Number(input.max_pages));
    if (!Number.isFinite(pages) || pages < 1 || pages > MAX_PAGES) throw httpError(`Nombre de pages entre 1 et ${MAX_PAGES}.`);
    data.max_pages = pages;
  }
  return data;
};
