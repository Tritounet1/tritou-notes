import { Link, useLocation, useNavigate } from "react-router-dom";
import { apiFetch } from "../api";
import { useAuth } from "../hooks/useAuth";
import { notifyDocumentsChanged } from "../utils/documentEvents";

// Phones (below 840 px): the main destinations at the bottom of the screen, within thumb reach.
// Hidden while the editor's keyboard toolbar is shown (body.editor-keyboard).

const Icon = ({ d }: { d: string }) => (
  <svg aria-hidden="true" className="h-[22px] w-[22px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

export const MobileTabBar = ({ onMenu }: { onMenu: () => void }) => {
  const { hasPermission } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const item = (active: boolean) => `flex min-w-0 flex-1 flex-col items-center gap-0.5 pt-2 pb-1.5 text-[10.5px] font-medium transition ${active ? "text-ink" : "text-muted"}`;

  const createPage = async () => {
    const res = await apiFetch("/api/documents", { method: "POST", body: JSON.stringify({ title: "Sans titre", type: "TEXT" }) });
    if (!res.ok) return;
    notifyDocumentsChanged();
    navigate(`/document/${(await res.json()).id}`);
  };

  return (
    <nav aria-label="Navigation principale" className="mobile-tabbar fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur min-[840px]:hidden">
      <Link to="/dashboard" className={item(location.pathname === "/dashboard")} aria-current={location.pathname === "/dashboard" ? "page" : undefined}>
        <Icon d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
        Accueil
      </Link>
      <Link to="/today" className={item(location.pathname === "/today")} aria-current={location.pathname === "/today" ? "page" : undefined}>
        <Icon d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 14l2 2 4-4" />
        Aujourd’hui
      </Link>
      {hasPermission("createDocument") && (
        <button type="button" onClick={() => void createPage()} aria-label="Nouvelle page" className="flex flex-1 items-center justify-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-ink text-neon shadow-sm">
            <Icon d="M12 5v14M5 12h14" />
          </span>
        </button>
      )}
      {hasPermission("useAiChatBot") && (
        <Link to="/assistant" className={item(location.pathname.startsWith("/assistant"))} aria-current={location.pathname.startsWith("/assistant") ? "page" : undefined}>
          <Icon d="M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7-4.7-1.8 4.7-1.8zM19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z" />
          Assistant
        </Link>
      )}
      <button type="button" onClick={onMenu} className={item(false)}>
        <Icon d="M4 7h16M4 12h16M4 17h16" />
        Menu
      </button>
    </nav>
  );
};
