// Tasks of to-do pages (mirrors api/src/utils/todos.ts).

export type TodoPriority = "high" | "medium" | "low";

export interface TodoItem {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  createdAt: string;
  /** "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm". */
  due?: string;
  priority?: TodoPriority;
  /** Parent task of a sub-task (one level). */
  parentId?: string;
  /** Email + notification when due. */
  remind?: boolean;
  /** Board column of an open task ("doing": in progress); done tasks are `completed`. */
  status?: "doing";
}

export const PRIORITIES: { value: TodoPriority; label: string; className: string }[] = [
  { value: "high", label: "Haute", className: "text-danger-ink" },
  { value: "medium", label: "Moyenne", className: "text-coral-ink" },
  { value: "low", label: "Basse", className: "text-indigo" },
];

const pad = (n: number) => String(n).padStart(2, "0");

/** A date as "YYYY-MM-DD" in local time. */
export const isoDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const addDays = (day: string, days: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return isoDay(new Date(y, m - 1, d + days));
};

export type DueState = "overdue" | "today" | "soon" | "later";

/** Where a due date stands compared to `today` ("soon": within the next 7 days). */
export const dueState = (due: string, today = isoDay(new Date()), now = new Date()): DueState => {
  const day = due.slice(0, 10);
  if (day < today) return "overdue";
  if (day === today) {
    if (due.length > 10) {
      const [h, min] = due.slice(11).split(":").map(Number);
      if (h * 60 + min < now.getHours() * 60 + now.getMinutes()) return "overdue";
    }
    return "today";
  }
  return day <= addDays(today, 7) ? "soon" : "later";
};

/** "Aujourd'hui", "Demain", "Hier", "lun. 1 déc." (+ the time). */
export const formatDue = (due: string, today = isoDay(new Date())) => {
  const day = due.slice(0, 10);
  const [y, m, d] = day.split("-").map(Number);
  const label =
    day === today
      ? "Aujourd’hui"
      : day === addDays(today, 1)
        ? "Demain"
        : day === addDays(today, -1)
          ? "Hier"
          : new Date(y, m - 1, d).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", ...(y !== Number(today.slice(0, 4)) && { year: "numeric" }) });
  return due.length > 10 ? `${label} ${due.slice(11)}` : label;
};

export const DUE_TONES: Record<DueState, string> = {
  overdue: "bg-danger-tint text-danger-ink",
  today: "bg-neon-tint text-neon-ink",
  soon: "bg-indigo-tint text-indigo",
  later: "bg-chip text-ink-2",
};
