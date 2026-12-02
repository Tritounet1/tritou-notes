import { useState } from "react";
import { Link } from "react-router-dom";
import type { ShortcutPage } from "../../hooks/useShortcuts";
import { docTypeStyles } from "../../utils/docTypes";
import { relativeTime } from "../../utils/relativeTime";
import { Empty, Widget } from "./Widget";

// "Reprendre": the pages opened last, and the starred ones.

const Row = ({ page, when }: { page: ShortcutPage; when?: string }) => {
  const style = docTypeStyles[page.type];
  return (
    <li>
      <Link to={`/document/${page.id}`} className="flex items-center gap-3 rounded-lg px-1.5 py-2 hover:bg-paper-soft">
        <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-base ${style.chip}`}>
          {page.icon || <span className={`h-2 w-2 rounded-[3px] ${style.dot}`} />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-ink">{page.title || "Sans titre"}</span>
          <span className="text-xs text-muted">{style.label}</span>
        </span>
        {when && <span className="shrink-0 text-xs text-muted">{relativeTime(when)}</span>}
      </Link>
    </li>
  );
};

export const ShortcutsWidget = ({ recents, favorites }: { recents: ShortcutPage[]; favorites: ShortcutPage[] }) => {
  const [tab, setTab] = useState<"recents" | "favorites">("recents");
  const list = tab === "recents" ? recents : favorites;
  return (
    <Widget
      title="Reprendre"
      actions={
        favorites.length > 0 && (
          <div role="group" aria-label="Afficher" className="segmented text-xs">
            <button type="button" aria-pressed={tab === "recents"} onClick={() => setTab("recents")}>Récents</button>
            <button type="button" aria-pressed={tab === "favorites"} onClick={() => setTab("favorites")}>★ Favoris</button>
          </div>
        )
      }
    >
      {list.length ? (
        <ul className="-mx-0.5 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {list.slice(0, 8).map((page) => (
            <Row key={page.id} page={page} when={tab === "recents" ? (page.visited_at ?? page.last_update) : undefined} />
          ))}
        </ul>
      ) : (
        <Empty>{tab === "recents" ? "Les pages que vous ouvrez apparaîtront ici." : "Ajoutez une page aux favoris (★ en haut d’une page)."}</Empty>
      )}
    </Widget>
  );
};
