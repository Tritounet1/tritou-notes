import { useEffect, useRef, useState } from "react";
import { API_URL } from "../api";
import { cellsToCsv, databaseToCsv, exportMarkdown, todosToMarkdown } from "../utils/importExport";

// "Exporter" in a page's toolbar: Markdown, CSV (spreadsheets) or PDF (the browser's print).

interface ExportMenuProps {
  title: string;
  type: "TEXT" | "EXCEL" | "TODO" | "DATABASE";
  text: string;
  subPages: { id: number; title: string }[];
  documentId: number;
}

const download = (name: string, content: string, mime: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const fileName = (title: string, ext: string) => `${(title || "Sans titre").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 100)}.${ext}`;

export const ExportMenu = ({ title, type, text, subPages, documentId }: ExportMenuProps) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const items = [
    ...(type === "TEXT" ? [{ label: "Markdown (.md)", run: () => download(fileName(title, "md"), exportMarkdown(title, text, new Map(subPages.map((page) => [page.id, page.title])), window.location.origin, { documentId, apiOrigin: API_URL }), "text/markdown") }] : []),
    ...(type === "TODO" ? [{ label: "Markdown (.md)", run: () => download(fileName(title, "md"), todosToMarkdown(title, text), "text/markdown") }] : []),
    ...(type === "EXCEL" ? [{ label: "CSV (.csv)", run: () => download(fileName(title, "csv"), cellsToCsv(text), "text/csv") }] : []),
    ...(type === "DATABASE" ? [{ label: "CSV (.csv)", run: () => download(fileName(title, "csv"), databaseToCsv(text), "text/csv") }] : []),
    { label: "PDF (imprimer)", run: () => window.print() },
  ];

  return (
    <div ref={root} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Exporter la page" title="Exporter" className="icon-btn h-[34px] w-[34px] rounded-[9px] text-ink-2">
        <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-48 rounded-[12px] bg-paper p-1.5 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          <p className="eyebrow px-2 pt-1 pb-1">Exporter</p>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.run();
              }}
              className="flex w-full cursor-pointer rounded-[8px] px-2 py-1.5 text-left text-[13px] text-ink-2 hover:bg-paper-soft hover:text-ink"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
