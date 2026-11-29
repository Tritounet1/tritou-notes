import { useEffect, useState } from "react";
import { apiFetch } from "../api";

// What the last run of a scheduler changed (new, gone, changed items), and the CSV export of
// its whole history.

interface ItemSummary {
  label: string;
  link: string | null;
}

interface UrlChanges {
  url: string;
  at: string | null;
  previousAt: string | null;
  added: ItemSummary[];
  removed: ItemSummary[];
  changed: (ItemSummary & { changes: { field: string; before: string; after: string; percent: number | null }[] })[];
  unchanged: number;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

const Item = ({ item }: { item: ItemSummary }) =>
  item.link ? (
    <a href={item.link} target="_blank" rel="noreferrer" className="truncate hover:underline">{item.label}</a>
  ) : (
    <span className="truncate">{item.label}</span>
  );

export const SchedulerChanges = ({ schedulerId, refreshKey }: { schedulerId: number; refreshKey?: unknown }) => {
  const [urls, setUrls] = useState<UrlChanges[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    apiFetch(`/api/scraping-schedulers/${schedulerId}/changes`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error())))
      .then((data) => alive && setUrls(data.urls))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [schedulerId, refreshKey]);

  const totals = (urls ?? []).reduce((sum, url) => ({ added: sum.added + url.added.length, removed: sum.removed + url.removed.length, changed: sum.changed + url.changed.length }), { added: 0, removed: 0, changed: 0 });
  const compared = (urls ?? []).filter((url) => url.previousAt);

  return (
    <section className="card flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="section-title">Dernière exécution</h2>
        <button
          type="button"
          onClick={async () => {
            // Through apiFetch (session cookie, API on another origin), then saved as a file.
            const res = await apiFetch(`/api/scraping-schedulers/${schedulerId}/history.csv`).catch(() => null);
            if (!res?.ok) return setError(true);
            const url = URL.createObjectURL(await res.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = `planificateur-${schedulerId}.csv`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
          className="btn-secondary min-h-9 text-xs"
        >
          Exporter l’historique (CSV)
        </button>
      </div>
      {error ? (
        <p className="text-sm text-danger-ink">Les changements n’ont pas pu être chargés.</p>
      ) : urls === null ? (
        <p className="text-sm text-muted">Chargement…</p>
      ) : compared.length === 0 ? (
        <p className="text-sm text-muted">Il faut au moins deux exécutions réussies pour comparer.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 text-xs font-medium">
            <span className="pill bg-neon-tint text-neon-ink">+{totals.added} nouveau{totals.added > 1 ? "x" : ""}</span>
            <span className="pill bg-danger-tint text-danger-ink">−{totals.removed} disparu{totals.removed > 1 ? "s" : ""}</span>
            <span className="pill bg-indigo-tint text-indigo-ink">{totals.changed} modifié{totals.changed > 1 ? "s" : ""}</span>
          </div>
          {compared.map((url) => (
            <div key={url.url} className="flex flex-col gap-2 border-t border-line-soft pt-3">
              <p className="truncate font-mono text-xs text-muted">
                {url.url} · {when(url.previousAt)} → {when(url.at)}
              </p>
              {!url.added.length && !url.removed.length && !url.changed.length ? (
                <p className="text-sm text-muted">Rien n’a changé ({url.unchanged} élément{url.unchanged > 1 ? "s" : ""}).</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {url.added.map((item, index) => (
                    <li key={`a${index}`} className="flex min-w-0 items-center gap-2 text-ink">
                      <span className="font-mono text-neon-dot">+</span>
                      <Item item={item} />
                    </li>
                  ))}
                  {url.removed.map((item, index) => (
                    <li key={`r${index}`} className="flex min-w-0 items-center gap-2 text-muted line-through">
                      <span className="font-mono text-danger no-underline">−</span>
                      <Item item={item} />
                    </li>
                  ))}
                  {url.changed.map((item, index) => (
                    <li key={`c${index}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-ink">
                      <span className="font-mono text-indigo">~</span>
                      <Item item={item} />
                      {item.changes.slice(0, 3).map((change) => (
                        <span key={change.field} className="text-xs text-muted">
                          {change.field} : <span className="line-through">{change.before || "∅"}</span> → <b className="font-semibold text-ink">{change.after || "∅"}</b>
                          {change.percent !== null && (
                            <span className={`ml-1 font-mono ${change.percent < 0 ? "text-neon-ink" : "text-danger-ink"}`}>
                              {change.percent > 0 ? "+" : ""}
                              {change.percent} %
                            </span>
                          )}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
};
