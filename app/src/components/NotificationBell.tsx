import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { apiFetch } from "../api";

// Bell of the sidebar: unread count (refreshed every minute and when the window gets the
// focus back) and the list of notifications (alerts, failures, reminders, assistant runs).

interface AppNotification {
  id: number;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

const POLL_MS = 60_000;

const timeAgo = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
};

export const NotificationBell = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  // Fixed position: the sidebar scrolls and would clip the list.
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const root = useRef<HTMLDivElement>(null);

  const refreshCount = useCallback(() => {
    apiFetch("/api/notifications/unread")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setUnread(data.unread))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshCount();
    const timer = window.setInterval(() => document.visibilityState === "visible" && refreshCount(), POLL_MS);
    window.addEventListener("focus", refreshCount);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshCount);
    };
  }, [refreshCount]);

  // Following a link closes the list (state adjusted while rendering, not in an effect).
  const [path, setPath] = useState(location.pathname);
  if (path !== location.pathname) {
    setPath(location.pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    apiFetch("/api/notifications")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        setItems(data.notifications);
        setUnread(data.unread);
      })
      .catch(() => setItems([]));
    const close = (event: MouseEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const markAllRead = async () => {
    await apiFetch("/api/notifications/read", { method: "POST" });
    setUnread(0);
    setItems((list) => list?.map((item) => ({ ...item, read_at: item.read_at ?? new Date().toISOString() })) ?? null);
  };

  const clearAll = async () => {
    await apiFetch("/api/notifications", { method: "DELETE" });
    setUnread(0);
    setItems([]);
  };

  const openItem = (item: AppNotification) => {
    if (!item.read_at) {
      void apiFetch(`/api/notifications/${item.id}/read`, { method: "POST" });
      setUnread((count) => Math.max(0, count - 1));
      setItems((list) => list?.map((other) => (other.id === item.id ? { ...other, read_at: new Date().toISOString() } : other)) ?? null);
    }
    if (item.link) navigate(item.link);
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setPosition({ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 348)) });
          setOpen((value) => !value);
        }}
        aria-expanded={open}
        aria-label={unread ? `Notifications (${unread} non lues)` : "Notifications"}
        title="Notifications"
        className="icon-btn relative h-9 w-9"
      >
        <svg aria-hidden="true" className="h-[17px] w-[17px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9zM10 20a2 2 0 0 0 4 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 font-mono text-[10px] font-bold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" style={position} className="fixed z-50 flex max-h-[70vh] w-[min(340px,calc(100vw-16px))] flex-col rounded-[14px] bg-paper shadow-[0_18px_50px_-12px_rgba(28,27,25,0.35),0_0_0_1px_var(--color-line-strong)]">
          <div className="flex items-center justify-between gap-2 border-b border-line-soft px-3.5 py-2.5">
            <span className="text-[13px] font-semibold text-ink">Notifications</span>
            <span className="flex gap-1">
              {unread > 0 && <button type="button" onClick={markAllRead} className="cursor-pointer rounded-md px-1.5 py-0.5 text-[12px] text-indigo-ink hover:bg-indigo-tint">Tout marquer lu</button>}
              {items && items.length > 0 && <button type="button" onClick={clearAll} className="cursor-pointer rounded-md px-1.5 py-0.5 text-[12px] text-muted hover:bg-chip hover:text-ink">Effacer</button>}
            </span>
          </div>
          <ul className="flex min-h-0 flex-col overflow-y-auto p-1.5">
            {items === null && <li className="px-2 py-6 text-center text-[13px] text-muted">Chargement…</li>}
            {items?.length === 0 && <li className="px-2 py-6 text-center text-[13px] text-muted">Aucune notification. Les alertes de vos planificateurs et vos rappels arriveront ici.</li>}
            {items?.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => openItem(item)}
                  className={`flex w-full cursor-pointer gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition hover:bg-paper-soft ${item.read_at ? "" : "bg-indigo-tint/40"}`}
                >
                  <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.read_at ? "bg-transparent" : "bg-indigo"}`} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[13px] font-medium leading-snug text-ink">{item.title}</span>
                    {item.body && <span className="line-clamp-3 whitespace-pre-line text-[12px] leading-snug text-muted">{item.body}</span>}
                    <span className="font-mono text-[10.5px] text-muted/80">{timeAgo(item.created_at)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
