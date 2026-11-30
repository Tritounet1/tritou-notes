import { Link } from "react-router-dom";
import { apiFetch } from "../../api";
import { relativeTime } from "../../utils/relativeTime";
import { Widget } from "./Widget";

// The latest notifications (price alerts, failures, reminders, mentions, assistant runs).

export interface DashboardNotification {
  id: number;
  title: string;
  body: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export const ActivityWidget = ({ notifications, unread, onRead }: { notifications: DashboardNotification[]; unread: number; onRead: (id?: number) => void }) => {
  const read = (id?: number) => {
    onRead(id);
    void apiFetch(id === undefined ? "/api/notifications/read" : `/api/notifications/${id}/read`, { method: "POST" }).catch(() => undefined);
  };
  return (
    <Widget
      title="Activité"
      badge={unread > 0 && <span className="pill bg-coral-tint text-coral-ink">{unread} nouvelle{unread > 1 ? "s" : ""}</span>}
      actions={
        unread > 0 && (
          <button type="button" onClick={() => read()} className="text-[13px] font-medium text-muted hover:text-ink">
            Tout lu
          </button>
        )
      }
    >
      <ul className="flex flex-col">
        {notifications.slice(0, 6).map((item) => {
          const content = (
            <>
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.read_at ? "bg-transparent" : "bg-coral"}`} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className={`truncate text-sm ${item.read_at ? "text-ink-2" : "font-semibold text-ink"}`}>{item.title}</span>
                {item.body && <span className="line-clamp-2 text-xs text-muted">{item.body}</span>}
              </span>
              <span className="shrink-0 text-xs text-muted">{relativeTime(item.created_at)}</span>
            </>
          );
          const className = "-mx-1 flex items-start gap-2.5 rounded-lg px-1 py-2 hover:bg-paper-soft";
          return (
            <li key={item.id}>
              {item.link ? (
                <Link to={item.link} onClick={() => !item.read_at && read(item.id)} className={className}>
                  {content}
                </Link>
              ) : (
                <div className={className}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Widget>
  );
};
