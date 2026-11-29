import { describe, expect, it } from "vitest";
import type { TodoItem } from "./todos";
import { moveTodo, outdentTodo, parseTodos, removeTodo, todoTree, toggleTodo } from "./todoTree";

const task = (id: string, extra: Partial<TodoItem> = {}): TodoItem => ({ id, title: id, description: "", completed: false, createdAt: "", ...extra });
const ids = (list: TodoItem[]) => list.map((todo) => todo.id);

describe("to-do tree", () => {
  const list = [task("a"), task("a1", { parentId: "a" }), task("b"), task("orphan", { parentId: "gone" }), task("c", { completed: true })];

  it("shows sub-tasks under their task, orphans as tasks", () => {
    const { roots, withChildren, isChild } = todoTree(list);
    expect(ids(roots)).toEqual(["a", "b", "orphan", "c"]);
    expect(ids(withChildren(roots))).toEqual(["a", "a1", "b", "orphan", "c"]);
    expect(isChild(list[3])).toBe(false);
  });

  it("checks sub-tasks with their task, and removes them with it", () => {
    expect(toggleTodo(list, "a").filter((todo) => todo.completed).map((todo) => todo.id)).toEqual(["a", "a1", "c"]);
    expect(ids(removeTodo(list, "a"))).toEqual(["b", "orphan", "c"]);
  });

  it("outdents right after the former parent and moves among siblings only", () => {
    const withTwo = [task("a"), task("a1", { parentId: "a" }), task("a2", { parentId: "a" }), task("b")];
    expect(outdentTodo(withTwo, "a2").map((todo) => [todo.id, todo.parentId ?? null])).toEqual([["a", null], ["a2", null], ["a1", "a"], ["b", null]]);
    expect(ids(moveTodo(withTwo, "a2", -1))).toEqual(["a", "a2", "a1", "b"]);
    expect(ids(moveTodo(withTwo, "b", -1))).toEqual(["b", "a1", "a2", "a"]);
    // The done section stays apart.
    expect(ids(moveTodo(list, "c", -1))).toEqual(ids(list));
  });

  it("reads a broken list as empty and fills missing fields", () => {
    expect(parseTodos("{nope")).toEqual([]);
    expect(parseTodos(JSON.stringify({ todos: [{ id: "x", title: 3 }] }))[0]).toMatchObject({ id: "x", title: "3", description: "", completed: false });
  });
});
