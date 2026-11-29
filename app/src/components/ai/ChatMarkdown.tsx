import { memo, type ReactNode } from "react";
import Markdown from "react-markdown";
import { Link } from "react-router-dom";
import remarkGfm from "remark-gfm";
import { appRoute, type AppRouteKind } from "./appRoutes";

// Assistant replies: compact Markdown, where links to the app's screens become chips that
// navigate inside the app.

const ICONS: Record<AppRouteKind, ReactNode> = {
  page: <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5" />,
  scheduler: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  scraper: <path d="m8 9-4 3 4 3M16 9l4 3-4 3M13 6l-2 12" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  section: <path d="M5 12h14M13 6l6 6-6 6" />,
};

const AppLinkChip = ({ path, kind, children }: { path: string; kind: AppRouteKind; children?: ReactNode }) => (
  <Link
    to={path}
    className="inline-flex max-w-full items-baseline gap-1 rounded-md bg-indigo-tint px-1.5 py-px align-baseline font-medium text-indigo-ink no-underline transition hover:bg-indigo-soft"
  >
    <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0 translate-y-[2px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      {ICONS[kind]}
    </svg>
    <span className="truncate">{children}</span>
  </Link>
);

const components = {
  p: ({ children }: { children?: ReactNode }) => <p className="mb-2.5 last:mb-0">{children}</p>,
  ul: ({ children }: { children?: ReactNode }) => <ul className="mb-2.5 flex list-disc flex-col gap-1 pl-5 marker:text-muted last:mb-0">{children}</ul>,
  ol: ({ children }: { children?: ReactNode }) => <ol className="mb-2.5 flex list-decimal flex-col gap-1 pl-5 marker:text-muted last:mb-0">{children}</ol>,
  h1: ({ children }: { children?: ReactNode }) => <h3 className="mt-4 mb-1.5 font-display text-[17px] font-bold text-ink first:mt-0">{children}</h3>,
  h2: ({ children }: { children?: ReactNode }) => <h3 className="mt-4 mb-1.5 font-display text-[17px] font-bold text-ink first:mt-0">{children}</h3>,
  h3: ({ children }: { children?: ReactNode }) => <h4 className="mt-3 mb-1 font-semibold text-ink first:mt-0">{children}</h4>,
  strong: ({ children }: { children?: ReactNode }) => <strong className="font-semibold text-ink">{children}</strong>,
  blockquote: ({ children }: { children?: ReactNode }) => <blockquote className="my-2 border-l-2 border-line-strong pl-3 text-muted">{children}</blockquote>,
  hr: () => <hr className="my-3 border-line-soft" />,
  a: ({ href, children }: { href?: string; children?: ReactNode }) => {
    const route = appRoute(href);
    if (route) return <AppLinkChip path={route.path} kind={route.kind}>{children}</AppLinkChip>;
    return <a href={href} target="_blank" rel="noopener noreferrer" className="text-indigo-ink underline decoration-indigo-soft underline-offset-2 hover:decoration-indigo">{children}</a>;
  },
  code: ({ className, children }: { className?: string; children?: ReactNode }) =>
    className?.includes("language-") ? (
      <pre className="my-2 overflow-x-auto rounded-[10px] bg-code px-3 py-2.5 text-[12px] leading-relaxed text-code-ink"><code className="font-mono">{children}</code></pre>
    ) : (
      <code className="rounded bg-chip px-1 py-0.5 font-mono text-[0.85em] text-ink">{children}</code>
    ),
  pre: ({ children }: { children?: ReactNode }) => <>{children}</>,
  table: ({ children }: { children?: ReactNode }) => (
    <div className="my-2 overflow-x-auto rounded-xl border border-line-strong">
      <table className="w-full border-collapse text-[13px] [&_td]:border-t [&_td]:border-line-soft [&_td]:px-3 [&_td]:py-1.5 [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted">{children}</table>
    </div>
  ),
};

const plugins = [remarkGfm];

export const ChatMarkdown = memo(({ text }: { text: string }) => (
  <Markdown remarkPlugins={plugins} components={components}>{text}</Markdown>
));
ChatMarkdown.displayName = "ChatMarkdown";
