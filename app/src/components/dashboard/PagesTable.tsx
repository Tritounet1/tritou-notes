import { useState } from "react";
import { Link } from "react-router-dom";
import { docTypeStyles } from "../../utils/docTypes";
import { relativeTime } from "../../utils/relativeTime";

// Every page, searchable, sortable and filterable by type; the first rows only until asked.

export interface DashboardDocument {
  id: number;
  title: string;
  public: boolean;
  last_update: string;
  type: "TEXT" | "EXCEL" | "TODO" | "DATABASE";
  parentId: number | null;
  folderId: number | null;
  icon?: string | null;
}

const ROWS = 8;
const TYPES = ["TEXT", "TODO", "EXCEL", "DATABASE"] as const;

export const PagesTable = ({ documents, folders, loading }: { documents: DashboardDocument[]; folders: Map<number, string>; loading: boolean }) => {
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"date" | "name">("date");
  const [type, setType] = useState<DashboardDocument["type"] | null>(null);
  const [all, setAll] = useState(false);
  const titles = new Map(documents.map((doc) => [doc.id, doc.title]));
  const needle = search.trim().toLowerCase();
  const rows = documents
    .filter((doc) => (!type || doc.type === type) && (doc.title || "").toLowerCase().includes(needle))
    .sort((a, b) => (sortBy === "date" ? new Date(b.last_update).getTime() - new Date(a.last_update).getTime() : (a.title || "").localeCompare(b.title || "", "fr")));
  const shown = all || needle ? rows : rows.slice(0, ROWS);
  const present = TYPES.filter((value) => documents.some((doc) => doc.type === value));

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="section-title mr-auto">
          Toutes les pages <span className="font-mono text-sm font-normal text-muted">{documents.length}</span>
        </h2>
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filtrer…" aria-label="Filtrer les pages" className="input min-h-9 w-44" />
        {present.length > 1 && (
          <div role="group" aria-label="Type" className="segmented">
            <button type="button" aria-pressed={type === null} onClick={() => setType(null)}>Tout</button>
            {present.map((value) => (
              <button key={value} type="button" aria-pressed={type === value} onClick={() => setType(value)}>{docTypeStyles[value].label}</button>
            ))}
          </div>
        )}
        <div role="group" aria-label="Trier par" className="segmented">
          <button type="button" aria-pressed={sortBy === "date"} onClick={() => setSortBy("date")}>Récents</button>
          <button type="button" aria-pressed={sortBy === "name"} onClick={() => setSortBy("name")}>A → Z</button>
        </div>
      </div>
      {loading ? (
        <p className="py-12 text-center text-muted">Chargement…</p>
      ) : !rows.length ? (
        <p className="rounded-[14px] border border-dashed border-line-strong py-12 text-center text-muted">{documents.length ? "Aucune page trouvée." : "Aucune page. Créez la première ci-dessus !"}</p>
      ) : (
        <div className="overflow-hidden rounded-[14px] border border-line">
          <ul className="divide-y divide-line-soft">
            {shown.map((doc) => {
              const style = docTypeStyles[doc.type];
              const where = doc.parentId !== null && titles.has(doc.parentId) ? titles.get(doc.parentId) || "Sans titre" : doc.folderId !== null ? folders.get(doc.folderId) : undefined;
              return (
                <li key={doc.id}>
                  <Link to={`/document/${doc.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm transition hover:bg-paper-soft">
                    <span className={`h-2 w-2 shrink-0 rounded-[3px] ${style.dot}`} />
                    <span className="flex min-w-0 flex-1 items-baseline gap-2">
                      <span className="truncate font-medium text-ink">{doc.icon ? `${doc.icon} ` : ""}{doc.title || "Sans titre"}</span>
                      {where && <span className="hidden truncate text-xs text-muted sm:inline">dans {where}</span>}
                    </span>
                    {doc.public && <span className="pill hidden bg-neon-tint text-[11px] text-neon-ink sm:inline-flex">Public</span>}
                    <span className={`pill hidden shrink-0 text-[11px] sm:inline-flex ${style.chip}`}>{style.label}</span>
                    <span className="w-24 shrink-0 text-right text-xs text-muted">{relativeTime(doc.last_update)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {!all && !needle && rows.length > ROWS && (
            <button type="button" onClick={() => setAll(true)} className="w-full border-t border-line-soft py-2.5 text-[13px] font-medium text-indigo-ink hover:bg-paper-soft">
              Afficher les {rows.length} pages
            </button>
          )}
        </div>
      )}
    </section>
  );
};
