import { useEffect, useRef, useState, type ReactNode } from "react";

// "Nouveau" on the home page: one button whose menu groups what can be created (pages, then
// scraping), instead of a row of buttons.

export interface NewMenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  tone: string;
  run: () => void;
}

export const NewMenu = ({ groups, busy }: { groups: { label: string; items: NewMenuItem[] }[]; busy: string | null }) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const close = (event: MouseEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        root.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} disabled={busy !== null} className="btn-primary min-h-11 gap-2 px-4">
        <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        {busy ? "Création…" : "Nouveau"}
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label="Nouveau" className="absolute right-0 top-full z-40 mt-2 flex w-[min(280px,calc(100vw-40px))] flex-col gap-0.5 rounded-2xl bg-paper p-2 shadow-[0_24px_48px_-16px_rgba(28,27,25,0.4),0_0_0_1px_var(--color-line-strong)]">
          {groups.map((group, index) => (
            <div key={group.label} role="group" aria-label={group.label} className="flex flex-col gap-0.5">
              {index > 0 && <div aria-hidden="true" className="mx-1 my-1.5 h-px bg-line" />}
              <p aria-hidden="true" className="eyebrow px-2.5 pt-1.5 pb-1">{group.label}</p>
              {group.items.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    item.run();
                  }}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[10px] px-2.5 text-left text-sm text-ink outline-none hover:bg-paper-soft focus-visible:bg-paper-soft"
                >
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${item.tone}`}>{item.icon}</span>
                  {item.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
