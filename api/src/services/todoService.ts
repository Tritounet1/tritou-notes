import { prisma } from "../config/prismaClient";
import { appQueue } from "../config/queue";
import { reviseDocument } from "../utils/documentRevision";
import { httpError, notFound } from "../utils/httpError";
import { dueInstant, todoExtras, todosOf, withExtras, type TodoItem } from "../utils/todos";
import { notify } from "./notificationService";

// Tasks of every to-do page: the "Aujourd'hui" agenda, checking a task from it, reminders.

export interface AgendaItem {
  documentId: number;
  pageTitle: string;
  pageIcon: string | null;
  todo: TodoItem;
  /** Title of the parent task, for a sub-task. */
  parentTitle: string | null;
}

/** Open tasks with a due date or a high priority, across all to-do pages (outside the trash). */
export const agenda = async (): Promise<AgendaItem[]> => {
  const pages = await prisma.document.findMany({ where: { type: "TODO", deleted_at: null }, select: { id: true, title: true, icon: true, text: true } });
  return pages.flatMap((page) => {
    const todos = todosOf(page.text);
    return todos
      .filter((todo) => !todo.completed && (todo.due || todo.priority === "high"))
      .map((todo) => ({
        documentId: page.id,
        pageTitle: page.title,
        pageIcon: page.icon,
        todo,
        parentTitle: todo.parentId ? (todos.find((other) => other.id === todo.parentId)?.title ?? null) : null,
      }));
  });
};

/** Checks or unchecks a task of a to-do page, its sub-tasks with it when checked (a version is kept, like any edit). */
export const setTodoCompleted = async (documentId: number, todoId: string, completed: boolean, userId: number) => {
  const page = await prisma.document.findFirst({ where: { id: documentId, type: "TODO", deleted_at: null } });
  if (!page) throw notFound("Liste de tâches introuvable");
  const todos = todosOf(page.text);
  if (!todos.some((todo) => todo.id === todoId)) throw notFound("Tâche introuvable");
  const next = todos.map((todo) => (todo.id === todoId || (completed && todo.parentId === todoId) ? { ...todo, completed } : todo));
  await reviseDocument(documentId, userId, { text: JSON.stringify({ todos: next }) }, { expectedLastUpdate: page.last_update });
  return next.find((todo) => todo.id === todoId)!;
};

/**
 * Sends the reminders that are due (tasks with remind, not done, due before `now`): a
 * notification and an email to the page's author. Each one is sent once per due date.
 */
export const sendDueReminders = async (now = new Date()) => {
  const pages = await prisma.document.findMany({
    where: { type: "TODO", deleted_at: null, text: { contains: '"remind":true' } },
    select: { id: true, title: true, text: true, authorId: true, lastEditorId: true },
  });
  let sent = 0;
  for (const page of pages) {
    const recipient = page.authorId ?? page.lastEditorId;
    if (recipient === null) continue;
    for (const todo of todosOf(page.text)) {
      if (!todo.remind || todo.completed || !todo.due || dueInstant(todo.due) > now) continue;
      // The unique row is the lock: a reminder already recorded is never sent twice.
      const created = await prisma.todoReminder.create({ data: { documentId: page.id, todoId: todo.id, due: todo.due } }).catch(() => null);
      if (!created) continue;
      const when = todo.due.includes("T") ? `le ${todo.due.slice(0, 10)} à ${todo.due.slice(11)}` : `le ${todo.due}`;
      await notify(recipient, {
        title: `Rappel : ${todo.title || "Tâche"}`,
        body: `${page.title || "Liste de tâches"} · échéance ${when}${todo.description ? `\n${todo.description}` : ""}`,
        link: `/document/${page.id}`,
        email: true,
        kind: "reminder",
      });
      sent += 1;
    }
  }
  return sent;
};

/** The reminder check runs every 5 minutes on the API's queue. */
export const scheduleTodoReminders = () => appQueue.upsertJobScheduler("todo-reminders", { pattern: "*/5 * * * *" }, { name: "todo-reminders", data: {} });


/** Adds a task at the end of a to-do page (quick add); a version is kept, like any edit. */
export const addTodo = async (documentId: number, userId: number, input: { title?: unknown; due?: unknown; priority?: unknown; description?: unknown }) => {
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 500) : "";
  if (!title) throw httpError("La tâche est vide.");
  const page = await prisma.document.findFirst({ where: { id: documentId, type: "TODO", deleted_at: null } });
  if (!page) throw notFound("Liste de tâches introuvable");
  const extras = todoExtras({ due: input.due === "" ? undefined : input.due, priority: input.priority === "" ? undefined : input.priority });
  const description = typeof input.description === "string" ? input.description.trim().slice(0, 2000) : "";
  const todo = withExtras({ id: Math.random().toString(36).slice(2, 10), title, description, completed: false, createdAt: new Date().toISOString() }, extras);
  await reviseDocument(documentId, userId, { text: JSON.stringify({ todos: [...todosOf(page.text), todo] }) }, { mergeRecent: true });
  return todo;
};
