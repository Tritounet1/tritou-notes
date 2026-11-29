import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { DOCUMENTS_CHANGED } from "../utils/documentEvents";

// The signed-in user's starred pages and recently opened pages (kept fresh on page changes).

export interface ShortcutPage {
  id: number;
  title: string;
  type: "TEXT" | "EXCEL" | "TODO" | "DATABASE";
  icon: string | null;
  cover: string | null;
  last_update: string;
  visited_at?: string;
}

export const useShortcuts = () => {
  const [shortcuts, setShortcuts] = useState<{ favorites: ShortcutPage[]; recents: ShortcutPage[] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      apiFetch("/api/documents/shortcuts")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => !cancelled && data && setShortcuts(data))
        .catch(() => undefined);
    void load();
    window.addEventListener(DOCUMENTS_CHANGED, load);
    return () => {
      cancelled = true;
      window.removeEventListener(DOCUMENTS_CHANGED, load);
    };
  }, []);
  return shortcuts;
};

/** Stars or unstars a page; the sidebar refreshes. */
export const setFavorite = async (documentId: number, favorite: boolean) => {
  const res = await apiFetch(`/api/documents/${documentId}/favorite`, { method: "PUT", body: JSON.stringify({ favorite }) });
  if (res.ok) window.dispatchEvent(new Event(DOCUMENTS_CHANGED));
  return res.ok;
};
