import { useEffect, useState } from "react";

// The headings (h1–h3) of a text page, read from the editor's DOM and kept up to date.

export interface OutlineEntry {
  level: number;
  text: string;
  element: HTMLElement;
}

/** The headings under `root`, kept up to date while the page is edited. */
/** `session` changes when the editor is mounted again (its element changes). */
export const useHeadings = (root: () => HTMLElement | null, enabled = true, session: unknown = null) => {
  const [headings, setHeadings] = useState<OutlineEntry[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let observer: MutationObserver | null = null;
    let frame = 0;
    const read = () => {
      const container = root();
      if (!container) return;
      const next = [...container.querySelectorAll<HTMLElement>(":scope > h1, :scope > h2, :scope > h3")]
        .map((element) => ({ level: Number(element.tagName[1]), text: element.textContent?.trim() ?? "", element }))
        .filter((entry) => entry.text);
      setHeadings((previous) => (previous.length === next.length && previous.every((entry, i) => entry.text === next[i].text && entry.level === next[i].level && entry.element === next[i].element) ? previous : next));
    };
    const attach = () => {
      const container = root();
      if (!container) {
        frame = requestAnimationFrame(attach);
        return;
      }
      read();
      observer = new MutationObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(read);
      });
      observer.observe(container, { childList: true, subtree: true, characterData: true });
    };
    attach();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [root, enabled, session]);
  return headings;
};

