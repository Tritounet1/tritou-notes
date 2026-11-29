// Links the assistant writes to the app's own screens ([Suivi prix](/document/6)). Only these
// routes become in-app navigation; anything else stays an external link.

export type AppRouteKind = "page" | "scheduler" | "scraper" | "user" | "settings" | "section";

const ROUTES: [RegExp, AppRouteKind][] = [
  [/^\/document\/\d+$/, "page"],
  [/^\/scraping-scheduler\/\d+$/, "scheduler"],
  [/^\/scraper\/\d+$/, "scraper"],
  [/^\/user\/\d+$/, "user"],
  [/^\/settings(?:\?tab=(?:account|notifications|ai|mail|mcp))?$/, "settings"],
  [/^\/(?:dashboard|assistant|scrapers|scraping-schedulers|instances|users|graph|today|trash)$/, "section"],
];

/** The in-app path of a link (relative, or absolute on this site), or null. */
export const appRoute = (href: string | undefined, origin = window.location.origin): { path: string; kind: AppRouteKind } | null => {
  if (!href) return null;
  let path = href.trim();
  if (/^https?:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      if (url.origin !== origin) return null;
      path = url.pathname + url.search;
    } catch {
      return null;
    }
  }
  path = path.replace(/\/+$/, "").replace(/#.*$/, "") || "/";
  const match = ROUTES.find(([pattern]) => pattern.test(path));
  return match ? { path, kind: match[1] } : null;
};
