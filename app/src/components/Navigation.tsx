import type { ReactNode } from "react";
import { notifyDocumentsChanged } from "../utils/documentEvents";
import { NotificationBell } from "./NotificationBell";
import { downloadFrom } from "../utils/download";
import { useDueCards } from "../utils/flashcards";
import { ImportDialog } from "./ImportDialog";
import { FavoritesSection } from "./FavoritesSection";
import { useEffect, useRef, useState } from "react";
import { getThemeChoice, setThemeChoice, type ThemeChoice } from "../utils/theme";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { apiFetch } from "../api";
import { useAuth } from "../hooks/useAuth";
import { PageTree } from "./PageTree";

const Icon = ({ d, className = "w-[17px] h-[17px]" }: { d: string; className?: string }) => (
  <svg className={`${className} shrink-0`} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);

const icons = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5",
  sparkle: "M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8zM19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z",
  today: "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 14l2 2 4-4",
  cards: "M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 9h6M9 13h4",
  graph: "M6 6a2 2 0 1 0 0 .1M18 8a2 2 0 1 0 0 .1M12 18a2 2 0 1 0 0 .1M7.7 7.2l8.6 1.6M7 7.8l4 8.4M17 9.8l-4 6.4",
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  code: "m8 8-5 4 5 4M16 8l5 4-5 4M14 4l-4 16",
  database: "M4 5c0 1.7 3.6 3 8 3s8-1.3 8-3-3.6-3-8-3-8 1.3-8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 3",
  users: "M9 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 9M22 21a7 7 0 0 0-4-6.3",
  settings: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M16 4v4M10 10v4M18 16v4",
  plus: "M12 5v14M5 12h14",
  trash: "M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3",
  logout: "M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3",
};


const THEMES: { value: ThemeChoice; label: string; icon: string }[] = [
  { value: "system", label: "Thème : système", icon: "M4 5h16v11H4zM9 20h6M12 16v4" },
  { value: "light", label: "Thème : clair", icon: "M12 4V2M12 22v-2M4.9 4.9 3.5 3.5M20.5 20.5l-1.4-1.4M4 12H2M22 12h-2M4.9 19.1l-1.4 1.4M20.5 3.5l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z" },
  { value: "dark", label: "Thème : sombre", icon: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" },
];

/** Cycles system → light → dark (saved on this device). */
const ThemeButton = () => {
  const [choice, setChoice] = useState<ThemeChoice>(getThemeChoice);
  const current = THEMES.find((theme) => theme.value === choice) ?? THEMES[0];
  const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
  return (
    <button
      type="button"
      onClick={() => {
        setThemeChoice(next.value);
        setChoice(next.value);
      }}
      aria-label={`${current.label} (changer)`}
      title={`${current.label} · cliquer pour « ${next.label.replace("Thème : ", "")} »`}
      className="icon-btn w-8 h-8"
    >
      <Icon d={current.icon} className="w-4 h-4" />
    </button>
  );
};

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const GROUPS_KEY = "tritou:nav-groups";
const readGroups = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "{}");
  } catch {
    return {};
  }
};

/** A collapsible group of links (closed by default, open while one of its pages is shown). */
const NavGroup = ({ label, icon, active, children }: { label: string; icon: string; active: boolean; children: ReactNode }) => {
  const [open, setOpen] = useState(() => readGroups()[label] ?? false);
  const shown = open || active;
  const toggle = () => {
    const next = !shown;
    setOpen(next);
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify({ ...readGroups(), [label]: next }));
    } catch {
      // Remembered for this visit only.
    }
  };
  return (
    <>
      <button type="button" onClick={toggle} aria-expanded={shown} className="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-sm text-ink-2 transition hover:bg-black/[0.04]">
        <Icon d={icon} />
        <span className="flex-1 truncate text-left">{label}</span>
        <Icon d="m9 6 6 6-6 6" className={`h-3.5 w-3.5 text-muted transition ${shown ? "rotate-90" : ""}`} />
      </button>
      {shown && <div className="ml-[19px] flex flex-col gap-0.5 border-l border-line-soft pl-1.5">{children}</div>}
    </>
  );
};

interface MenuLink {
  to: string;
  icon: string;
  label: string;
  active: boolean;
}

/** The account card; its menu holds the admin pages, settings, import/export, theme and logout. */
const UserMenu = ({ name, role, links, actions, onLogout }: { name: string; role: string; links: MenuLink[]; actions: { icon: string; label: string; run: () => void }[]; onLogout: () => void }) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const highlighted = links.some((link) => link.active);
  const row = "flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-left text-sm transition";
  return (
    <div ref={root} className="relative">
      {open && (
        <div role="menu" aria-label="Compte et espace" className="absolute inset-x-0 bottom-full z-30 mb-2 flex flex-col gap-0.5 rounded-[14px] bg-paper p-1.5 shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          {links.map((link) => (
            <Link key={link.to} role="menuitem" to={link.to} onClick={() => setOpen(false)} className={`${row} ${link.active ? "bg-paper-soft font-semibold text-ink" : "text-ink-2 hover:bg-paper-soft hover:text-ink"}`}>
              <Icon d={link.icon} className="h-4 w-4" />
              {link.label}
            </Link>
          ))}
          <div aria-hidden="true" className="mx-2 my-1 h-px bg-line-soft" />
          {actions.map((action) => (
            <button key={action.label} type="button" role="menuitem" onClick={() => { setOpen(false); action.run(); }} className={`${row} text-ink-2 hover:bg-paper-soft hover:text-ink`}>
              <Icon d={action.icon} className="h-4 w-4" />
              {action.label}
            </button>
          ))}
          <div aria-hidden="true" className="mx-2 my-1 h-px bg-line-soft" />
          <div className="flex items-center gap-1 px-1">
            <span className="flex-1 px-1.5 text-xs text-muted">Thème</span>
            <ThemeButton />
            <button type="button" role="menuitem" onClick={onLogout} className="flex min-h-8 cursor-pointer items-center gap-1.5 rounded-[9px] px-2 text-[13px] text-ink-2 transition hover:bg-danger-tint hover:text-danger-ink">
              <Icon d={icons.logout} className="h-4 w-4" />
              Déconnexion
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl border bg-paper-soft p-2 text-left transition hover:border-muted ${highlighted || open ? "border-muted" : "border-line-strong"}`}
      >
        <span className="w-8 h-8 rounded-full bg-neon text-ink flex items-center justify-center font-bold text-xs uppercase shrink-0">{name.slice(0, 2)}</span>
        <span className="flex flex-col leading-tight flex-1 min-w-0">
          <span className="font-semibold text-ink text-[13px] truncate">{name}</span>
          <span className="font-mono text-[10px] text-muted tracking-[0.06em]">{role}</span>
        </span>
        <span className="flex h-8 w-8 items-center justify-center rounded-lg text-muted" aria-hidden="true">
          <Icon d="M5 12h.01M12 12h.01M19 12h.01" className="h-4 w-4" />
        </span>
        <span className="sr-only">Menu du compte : utilisateurs, corbeille, paramètres, import, export, thème, déconnexion</span>
      </button>
    </div>
  );
};

export const Navigation = ({ onSearch }: { onSearch: () => void }) => {
  const { isAuthenticated, logout, user, isAdmin, hasPermission } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const dueCards = useDueCards(isAuthenticated);
  if (!isAuthenticated) {
    return null;
  }

  const isActive = (path: string) => {
    if (path === "/dashboard") return location.pathname === "/dashboard";
    if (path === "/scrapers") return location.pathname.startsWith("/scrapers") || location.pathname.startsWith("/scraper/");
    if (path === "/scraping-schedulers") {
      return location.pathname.startsWith("/scraping-schedulers") || location.pathname.startsWith("/scraping-scheduler/");
    }
    if (path === "/users") return location.pathname.startsWith("/users") || location.pathname.startsWith("/user/");
    return location.pathname.startsWith(path);
  };

  const itemClass = (active: boolean) =>
    `flex items-center gap-2.5 px-2.5 min-h-8 rounded-[9px] text-sm transition ${
      active
        ? "bg-paper text-ink font-semibold shadow-[0_1px_2px_rgba(28,27,25,0.06),0_0_0_1px_var(--color-line-strong)]"
        : "text-ink-2 hover:bg-black/[0.04]"
    }`;

  const navItem = (to: string, icon: string, label: string, badge?: number) => (
    <Link key={to} to={to} className={itemClass(isActive(to))}>
      <Icon d={icon} />
      <span className="flex-1 truncate">{label}</span>
      {badge ? <span className="rounded-full bg-coral px-1.5 font-mono text-[10.5px] font-bold text-white">{badge > 99 ? "99+" : badge}</span> : null}
    </Link>
  );

  const createPage = async () => {
    const res = await apiFetch("/api/documents", {
      method: "POST",
      body: JSON.stringify({ title: "Sans titre", type: "TEXT" }),
    });
    if (res.ok) {
      const doc = await res.json();
      notifyDocumentsChanged();
      navigate(`/document/${doc.id}`);
    }
  };

  const showScraping = hasPermission("accessScrapersPage") || hasPermission("accessInstancesScrapersPage");
  const scrapingActive = ["/scrapers", "/scraper/", "/instances", "/scraping-scheduler"].some((path) => location.pathname.startsWith(path));

  return (
    <nav aria-label="Navigation principale" className="flex h-full min-h-0 flex-col gap-3 px-2.5 py-3.5 text-ink-2">
      <div className="flex items-center gap-1">
        <Link to="/dashboard" className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 rounded-[10px] min-h-11 hover:bg-black/[0.04]">
          <span className="w-[30px] h-[30px] rounded-[9px] bg-ink text-neon flex items-center justify-center font-display font-extrabold text-lg -rotate-6">
            t
          </span>
          <span className="flex flex-col leading-tight">
            <span className="font-display font-bold text-base text-ink tracking-tight">tritou</span>
            <span className="text-xs text-muted truncate">Espace de {user?.username}</span>
          </span>
        </Link>
        <NotificationBell />
      </div>

      <div className="flex flex-col gap-0.5">
        <button
          type="button"
          onClick={onSearch}
          className="flex items-center gap-2.5 px-2.5 min-h-9 mb-2 rounded-[9px] border border-line-strong bg-paper-soft text-sm text-muted hover:text-ink transition cursor-pointer"
        >
          <Icon d={icons.search} className="w-4 h-4" />
          <span className="flex-1 text-left">Rechercher</span>
          <kbd className="font-mono text-[11px] px-1.5 py-0.5 rounded-[5px] bg-paper border border-line-strong">
            {isMac ? "⌘K" : "Ctrl K"}
          </kbd>
        </button>
        {navItem("/dashboard", icons.home, "Accueil")}
        {navItem("/today", icons.today, "Aujourd’hui")}
        {navItem("/review", icons.cards, "Réviser", dueCards)}
        {navItem("/graph", icons.graph, "Graphe des pages")}
        {hasPermission("useAiChatBot") && navItem("/assistant", icons.sparkle, "Assistant IA")}
        {showScraping && (
          <NavGroup label="Scraping" icon={icons.code} active={scrapingActive}>
            {hasPermission("accessScrapersPage") && navItem("/scrapers", icons.code, "Scrapers")}
            {hasPermission("accessInstancesScrapersPage") && navItem("/instances", icons.database, "Instances")}
            {hasPermission("accessScrapersPage") && navItem("/scraping-schedulers", icons.clock, "Planificateurs")}
          </NavGroup>
        )}
      </div>

      {/* Only the pages scroll; the rest of the sidebar stays in place. */}
      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-[18px] overflow-y-auto overscroll-contain border-t border-line-soft px-1 pt-3 [scrollbar-width:thin]">
        <FavoritesSection />
        <PageTree
          footer={
            hasPermission("createDocument") && (
              <button
                type="button"
                onClick={createPage}
                className="mt-1 flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-[9px] border border-dashed border-stone-line px-2.5 text-sm text-muted transition hover:border-muted hover:bg-black/[0.04] hover:text-ink"
              >
                <Icon d={icons.plus} className="h-4 w-4" />
                Nouvelle page
              </button>
            )
          }
        />
      </div>

      {hasPermission("createDocument") && importing && <ImportDialog onClose={() => setImporting(false)} />}
      <div className="flex flex-col gap-2">

        <UserMenu
          name={user?.username ?? ""}
          role={isAdmin ? "ADMIN" : "MEMBRE"}
          onLogout={logout}
          links={[
            ...(isAdmin ? [{ to: "/users", icon: icons.users, label: "Utilisateurs", active: isActive("/users") }] : []),
            ...(hasPermission("deleteDocument") ? [{ to: "/trash", icon: icons.trash, label: "Corbeille", active: isActive("/trash") }] : []),
            { to: "/settings", icon: icons.settings, label: "Paramètres", active: isActive("/settings") },
          ]}
          actions={[
            ...(hasPermission("createDocument") ? [{ icon: "M12 20V9M7 14l5-5 5 5M5 4h14", label: "Importer…", run: () => setImporting(true) }] : []),
            {
              icon: "M12 4v11M7 10l5 5 5-5M5 20h14",
              label: exporting ? "Export en cours…" : "Exporter tout (.zip)",
              run: async () => {
                setExporting(true);
                await downloadFrom("/api/documents/export", "tritou-notes.zip").catch((failure) => window.alert(failure instanceof Error ? failure.message : "L’export a échoué."));
                setExporting(false);
              },
            },
          ]}
        />
      </div>
    </nav>
  );
};
