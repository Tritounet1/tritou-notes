import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/** A dashboard block: title (with an optional badge), a "see all" link, its content. */
export const Widget = ({ title, badge, more, actions, children, className = "" }: { title: ReactNode; badge?: ReactNode; more?: { to: string; label?: string }; actions?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`card flex min-w-0 flex-col gap-3 p-4 sm:p-5 ${className}`}>
    <header className="flex min-h-7 items-center gap-2">
      <h2 className="font-display text-[17px] font-bold tracking-[-0.01em] text-ink">{title}</h2>
      {badge}
      <span className="ml-auto flex items-center gap-2">
        {actions}
        {more && (
          <Link to={more.to} className="text-[13px] font-medium text-indigo-ink hover:text-ink">
            {more.label ?? "Tout voir"} →
          </Link>
        )}
      </span>
    </header>
    {children}
  </section>
);

export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-xl border border-dashed border-line-strong px-4 py-5 text-center text-[13px] text-muted">{children}</p>;
