import { SCHEDULER_TIMEZONE } from "./cronSchedule";
import { httpError } from "./httpError";

// To-do pages: { todos: TodoItem[] } (mirrors app/src/components/TodoEditor.tsx). A flat list:
// sub-tasks point to their parent task (parentId) and follow it.

export type TodoPriority = "high" | "medium" | "low";

export interface TodoItem {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  createdAt: string;
  /** Due date "YYYY-MM-DD", or date and time "YYYY-MM-DDTHH:mm" (workspace time zone). */
  due?: string;
  priority?: TodoPriority;
  /** Parent task of a sub-task. */
  parentId?: string;
  /** Email + notification when due (at its time, or 9:00 on the day). */
  remind?: boolean;
  /** Board column of an open task ("doing": in progress); done tasks are `completed`. */
  status?: "doing";
}

export const todosOf = (text: string): TodoItem[] => {
  try {
    const todos = JSON.parse(text || "{}").todos;
    return Array.isArray(todos) ? todos : [];
  } catch {
    return [];
  }
};

const DUE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/** Validated optional fields of a task (undefined: unchanged, null: removed). */
export const todoExtras = (input: { due?: unknown; priority?: unknown; parentId?: unknown; remind?: unknown; status?: unknown }) => {
  const extras: { due?: string | null; priority?: TodoPriority | null; parentId?: string | null; remind?: boolean; status?: "doing" | null } = {};
  if (input.due !== undefined) {
    if (input.due === null || input.due === "") extras.due = null;
    else if (typeof input.due !== "string" || !DUE.test(input.due) || Number.isNaN(Date.parse(input.due.slice(0, 10)))) throw httpError("Échéance invalide (AAAA-MM-JJ ou AAAA-MM-JJTHH:MM).");
    else extras.due = input.due;
  }
  if (input.priority !== undefined) {
    if (input.priority === null || input.priority === "") extras.priority = null;
    else if (!["high", "medium", "low"].includes(String(input.priority))) throw httpError("Priorité invalide (high, medium ou low).");
    else extras.priority = input.priority as TodoPriority;
  }
  if (input.parentId !== undefined) extras.parentId = input.parentId === null || input.parentId === "" ? null : String(input.parentId);
  if (input.remind !== undefined) extras.remind = Boolean(input.remind);
  if (input.status !== undefined) {
    if (input.status === null || input.status === "" || input.status === "todo") extras.status = null;
    else if (input.status !== "doing") throw httpError("Statut invalide (todo ou doing).");
    else extras.status = "doing";
  }
  return extras;
};

/** Applies extras to a task: null removes a field. */
export const withExtras = (todo: TodoItem, extras: ReturnType<typeof todoExtras>): TodoItem => {
  const next: TodoItem = { ...todo };
  for (const [key, value] of Object.entries(extras) as [keyof typeof extras, unknown][]) {
    if (value === null) delete next[key];
    else if (value !== undefined) (next as unknown as Record<string, unknown>)[key] = value;
  }
  return next;
};

/** Minutes east of UTC of `timeZone` at `date`. */
const offsetMinutes = (date: Date, timeZone: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - date.getTime()) / 60_000);
};

/** When a task is due: its time, or 9:00 on its day, in the workspace time zone. */
export const dueInstant = (due: string, timeZone = SCHEDULER_TIMEZONE) => {
  const [day, time = "09:00"] = due.split("T");
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const naive = Date.UTC(year, month - 1, date, hour, minute);
  return new Date(naive - offsetMinutes(new Date(naive), timeZone) * 60_000);
};

/** Today's date "YYYY-MM-DD" in the workspace time zone. */
export const todayIn = (now = new Date(), timeZone = SCHEDULER_TIMEZONE) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
