import { Link } from "react-router-dom";
import { describeCron, formatRun, RUN_COLOR, STATUS_STYLE, type ScrapingScheduler } from "../../utils/schedulers";
import { Widget } from "./Widget";

// The schedulers: status, last runs, next run, failing URLs first.

const ORDER: Record<ScrapingScheduler["status"], number> = { RUNNING: 0, ERROR: 1, ACTIVATE: 2, DESACTIVATE: 3 };

export const LiveWidget = ({ schedulers }: { schedulers: ScrapingScheduler[] }) => {
  const sorted = [...schedulers].sort((a, b) => ORDER[a.status] - ORDER[b.status] || (b.health?.failing ?? 0) - (a.health?.failing ?? 0)).slice(0, 4);
  const running = schedulers.some((s) => s.status === "RUNNING");
  const active = schedulers.filter((s) => s.status !== "DESACTIVATE").length;
  return (
    <Widget
      title={
        <span className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${running ? "animate-pulse bg-indigo shadow-[0_0_0_4px_var(--color-indigo-soft)]" : active ? "bg-neon-dot" : "bg-muted"}`} />
          En direct
        </span>
      }
      badge={<span className="font-mono text-xs text-muted">{active}/{schedulers.length} actifs</span>}
      more={{ to: "/scraping-schedulers" }}
    >
      <ul className="flex flex-col divide-y divide-line-soft">
        {sorted.map((s) => {
          const st = STATUS_STYLE[s.status] ?? STATUS_STYLE.DESACTIVATE;
          const runs = (s.recentRuns ?? []).slice(-12);
          const failing = s.health?.failing ?? 0;
          return (
            <li key={s.id}>
              <Link to={`/scraping-scheduler/${s.id}`} className="flex flex-col gap-1.5 py-2.5 first:pt-0 hover:opacity-80">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-ink">{s.title}</span>
                  <span className={`pill ml-auto shrink-0 text-[11px] ${st.pill}`}>{st.label}</span>
                </span>
                {runs.length > 0 && (
                  <span className="flex gap-[3px]" aria-label={`${runs.length} derniers scrapes`}>
                    {runs.map((r, i) => (
                      <span key={i} title={`${r.status} · ${formatRun(r.at)}`} className={`h-2.5 max-w-5 flex-1 rounded-sm ${RUN_COLOR[r.status] ?? "bg-line-strong"}`} />
                    ))}
                  </span>
                )}
                <span className="truncate font-mono text-[11px] text-muted">
                  {failing > 0 && <span className="text-danger-ink">{failing} URL en échec · </span>}
                  {s.cron_expression ? (describeCron(s.cron_expression) ?? s.cron_expression) : "Pas de cron"}
                  {s.status !== "DESACTIVATE" && s.next_run_at && ` · ${formatRun(s.next_run_at)}`}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Widget>
  );
};
