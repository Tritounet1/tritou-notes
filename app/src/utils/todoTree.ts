import type { TodoItem } from "./todos";

// To-do lists are stored flat; sub-tasks point to their parent (one level). These functions
// return a new list for each change, so the editor and its tests share them.

export const newTodo = (title = ""): TodoItem => ({
  id: crypto.randomUUID().slice(0, 8),
  title,
  description: "",
  completed: false,
  createdAt: new Date().toISOString(),
});

export const parseTodos = (data: string): TodoItem[] => {
  try {
    const parsed = data ? JSON.parse(data) : {};
    return Array.isArray(parsed.todos)
      ? parsed.todos.map((todo: Partial<TodoItem>) => ({ ...newTodo(), ...todo, title: String(todo.title ?? ""), description: String(todo.description ?? "") }))
      : [];
  } catch {
    return [];
  }
};

/** The list seen as a tree: a sub-task whose parent is gone is a task again. */
export const todoTree = (todos: TodoItem[]) => {
  const ids = new Set(todos.map((todo) => todo.id));
  const isChild = (todo: TodoItem) => Boolean(todo.parentId && ids.has(todo.parentId));
  const childrenOf = (id: string) => todos.filter((todo) => todo.parentId === id);
  const roots = todos.filter((todo) => !isChild(todo));
  /** Tasks followed by their sub-tasks, in display order. */
  const withChildren = (list: TodoItem[]) => list.flatMap((todo) => [todo, ...childrenOf(todo.id)]);
  return { isChild, childrenOf, roots, withChildren };
};

export const insertAfter = (list: TodoItem[], id: string | null, items: TodoItem[]) => {
  if (id === null) return [...list, ...items];
  const index = list.findIndex((todo) => todo.id === id);
  return [...list.slice(0, index + 1), ...items, ...list.slice(index + 1)];
};

/** Removes a task and its sub-tasks. */
export const removeTodo = (list: TodoItem[], id: string) => list.filter((todo) => todo.id !== id && todo.parentId !== id);

/** Checks or unchecks a task; checking it checks its sub-tasks too. */
export const toggleTodo = (list: TodoItem[], id: string) => {
  const target = list.find((todo) => todo.id === id);
  if (!target) return list;
  const completed = !target.completed;
  return list.map((todo) => (todo.id === id || (completed && todo.parentId === id) ? { ...todo, completed } : todo));
};

/** A sub-task becomes a task again, right after its former parent. */
export const outdentTodo = (list: TodoItem[], id: string): TodoItem[] => {
  const todo = list.find((item) => item.id === id);
  if (!todo?.parentId) return list;
  const rest = list.filter((item) => item.id !== id);
  const task: TodoItem = { ...todo };
  delete task.parentId;
  const at = rest.findIndex((item) => item.id === todo.parentId) + 1;
  return [...rest.slice(0, at), task, ...rest.slice(at)];
};

/** Moves a task one place up or down among its siblings (same parent, or same section). */
export const moveTodo = (list: TodoItem[], id: string, direction: -1 | 1) => {
  const todo = list.find((item) => item.id === id);
  if (!todo) return list;
  const { isChild } = todoTree(list);
  const siblings = isChild(todo) ? list.filter((item) => item.parentId === todo.parentId) : list.filter((item) => !isChild(item) && item.completed === todo.completed);
  const target = siblings[siblings.indexOf(todo) + direction];
  if (!target) return list;
  const next = [...list];
  const [from, to] = [next.indexOf(todo), next.indexOf(target)];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
};
