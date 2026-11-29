import { Link, useLocation } from "react-router-dom";
import { useShortcuts } from "../hooks/useShortcuts";
import { docTypeStyles } from "../utils/docTypes";

// Starred pages, at the top of the sidebar (hidden while there are none).

export const FavoritesSection = () => {
  const shortcuts = useShortcuts();
  const location = useLocation();
  if (!shortcuts?.favorites.length) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="eyebrow px-2.5 pb-1">Favoris</div>
      {shortcuts.favorites.map((page) => {
        const active = location.pathname === `/document/${page.id}`;
        return (
          <Link
            key={page.id}
            to={`/document/${page.id}`}
            className={`flex min-h-8 items-center gap-2.5 rounded-[9px] px-2.5 text-sm transition ${active ? "bg-paper font-semibold text-ink shadow-[0_1px_2px_rgba(28,27,25,0.06),0_0_0_1px_var(--color-line-strong)]" : "text-ink-2 hover:bg-black/[0.04]"}`}
          >
            {page.icon ? (
              <span aria-hidden="true" className="w-4 text-center text-[13px] leading-none">{page.icon}</span>
            ) : (
              <span aria-hidden="true" className={`mx-[5px] h-1.5 w-1.5 shrink-0 rounded-full ${docTypeStyles[page.type]?.dot ?? "bg-stone"}`} />
            )}
            <span className="truncate">{page.title || "Sans titre"}</span>
          </Link>
        );
      })}
    </div>
  );
};
