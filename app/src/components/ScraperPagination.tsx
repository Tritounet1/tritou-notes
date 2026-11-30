import { useState } from "react";
import { apiFetch } from "../api";

// Pagination of a scraper: the "next page" link to follow and how many pages at most. The
// scraper's code must return a list; the pages' items are joined.

interface Props {
  scraperId: string;
  selector: string | null;
  maxPages: number;
  readOnly: boolean;
}

export const ScraperPagination = ({ scraperId, selector: initialSelector, maxPages: initialPages, readOnly }: Props) => {
  const [selector, setSelector] = useState(initialSelector ?? "");
  const [pages, setPages] = useState(String(initialPages || 1));
  const [state, setState] = useState<{ saved?: boolean; error?: string }>({});

  const save = async () => {
    setState({});
    const res = await apiFetch(`/api/scrapers/${scraperId}`, {
      method: "PUT",
      body: JSON.stringify({ next_page_selector: selector.trim() || null, max_pages: Number(pages) || 1 }),
    }).catch(() => null);
    if (res?.ok) setState({ saved: true });
    else setState({ error: (await res?.json().catch(() => null))?.message ?? "La pagination n’a pas pu être enregistrée." });
  };

  return (
    <div className="flex flex-col gap-2 border-t border-line-soft pt-4">
      <div>
        <p className="text-[13px] font-medium text-ink">Pagination</p>
        <p className="mt-0.5 text-xs text-muted">Suit le lien « page suivante » et ajoute les éléments de chaque page (le code doit renvoyer une liste). Vide : une seule page.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="label min-w-48 flex-1 text-xs">
          Lien « page suivante » (sélecteur CSS)
          <input value={selector} disabled={readOnly} onChange={(event) => setSelector(event.target.value)} placeholder="a.next, li.next > a, a[rel=next]" className="input min-h-9 font-mono text-xs" />
        </label>
        <label className="label w-28 text-xs">
          Pages au plus
          <input type="number" min={1} max={20} value={pages} disabled={readOnly} onChange={(event) => setPages(event.target.value)} className="input min-h-9 text-xs" />
        </label>
        {!readOnly && <button type="button" onClick={() => void save()} className="btn-secondary min-h-9 text-xs">Enregistrer</button>}
      </div>
      {state.saved && <p role="status" className="text-xs text-neon-ink">Pagination enregistrée.</p>}
      {state.error && <p role="alert" className="text-xs text-danger-ink">{state.error}</p>}
    </div>
  );
};
