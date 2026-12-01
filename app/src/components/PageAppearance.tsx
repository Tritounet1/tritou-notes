import { useEffect, useRef, useState, type ReactNode } from "react";
import { COVERS } from "../utils/covers";

// Cover and icon of a page: preset patterns / gradients or an https image, and an emoji.

const EMOJIS = [
  "📝", "📌", "📎", "📚", "📖", "🗂️", "🗒️", "📅", "✅", "☑️", "🎯", "🚀",
  "💡", "🔥", "⭐", "❤️", "🧠", "🛠️", "⚙️", "🔍", "📈", "📊", "💰", "🛒",
  "🏠", "✈️", "🍽️", "🍋", "☕", "🎵", "🎮", "📷", "🎨", "🌱", "🌍", "☀️",
  "🐱", "🐶", "⚽", "🏃", "💼", "🧾", "📦", "🔒", "🧪", "🤖", "🎁", "🗓️",
];

const usePopover = () => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => !ref.current?.contains(event.target as Node) && setOpen(false);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return { open, setOpen, ref };
};

const panel = "absolute z-40 rounded-[14px] bg-paper p-3 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]";

export const CoverPicker = ({ value, onChange }: { value: string | null; onChange: (cover: string | null) => void }) => {
  const { open, setOpen, ref } = usePopover();
  const [url, setUrl] = useState("");
  return (
    <div ref={ref} className="absolute right-3 bottom-3">
      <button type="button" onClick={() => setOpen(!open)} className="cursor-pointer rounded-lg bg-paper/90 px-2.5 py-1 text-xs font-medium text-ink-2 opacity-0 shadow-sm backdrop-blur transition group-hover:opacity-100 focus-visible:opacity-100 hover:text-ink">
        Changer la couverture
      </button>
      {open && (
        <div className={`${panel} right-0 bottom-full mb-2 flex w-[300px] flex-col gap-3`}>
          <div className="grid grid-cols-5 gap-1.5">
            {COVERS.map((cover) => (
              <button
                key={cover.id}
                type="button"
                title={cover.label}
                aria-label={`Couverture ${cover.label}`}
                aria-pressed={value === cover.id}
                onClick={() => {
                  onChange(cover.id);
                  setOpen(false);
                }}
                className={`h-10 cursor-pointer rounded-lg ring-offset-2 cover-${cover.id} ${value === cover.id ? "ring-2 ring-indigo" : "hover:ring-2 hover:ring-line-strong"}`}
              />
            ))}
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!url.trim().startsWith("https://")) return;
              onChange(url.trim());
              setUrl("");
              setOpen(false);
            }}
            className="flex gap-1.5"
          >
            <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://… (image)" aria-label="Adresse d’une image" className="input min-h-8 flex-1 text-xs" />
            <button type="submit" className="btn-secondary min-h-8 px-2 text-xs">OK</button>
          </form>
          {value && (
            <button type="button" onClick={() => { onChange(null); setOpen(false); }} className="cursor-pointer self-start text-xs text-muted hover:text-danger-ink">
              Revenir à la couverture par défaut
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const IconPicker = ({ value, editable, onChange, fallback }: { value: string | null; editable: boolean; onChange: (icon: string | null) => void; fallback: ReactNode }) => {
  const { open, setOpen, ref } = usePopover();
  const badge = (
    <span className={`relative flex h-[72px] w-[72px] -rotate-6 items-center justify-center rounded-[20px] shadow-[0_0_0_5px_var(--color-paper)] max-[639px]:h-14 max-[639px]:w-14 max-[639px]:rounded-2xl ${value ? "bg-paper text-[40px] max-[639px]:text-[30px]" : "bg-ink text-neon"}`}>
      {value ?? fallback}
    </span>
  );
  if (!editable) return <span aria-hidden="true" className="relative -mt-9 self-start">{badge}</span>;
  return (
    <div ref={ref} className="relative -mt-9 self-start">
      <button type="button" onClick={() => setOpen(!open)} aria-label="Changer l’icône de la page" title="Changer l’icône" className="cursor-pointer rounded-[20px] transition hover:scale-105">
        {badge}
      </button>
      {open && (
        <div className={`${panel} left-0 top-full mt-2 w-[296px]`}>
          <div className="grid grid-cols-8 gap-0.5">
            {EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  onChange(emoji);
                  setOpen(false);
                }}
                aria-label={`Icône ${emoji}`}
                className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-lg hover:bg-chip ${value === emoji ? "bg-indigo-tint" : ""}`}
              >
                {emoji}
              </button>
            ))}
          </div>
          {value && (
            <button type="button" onClick={() => { onChange(null); setOpen(false); }} className="mt-2 cursor-pointer text-xs text-muted hover:text-danger-ink">
              Retirer l’icône
            </button>
          )}
        </div>
      )}
    </div>
  );
};
