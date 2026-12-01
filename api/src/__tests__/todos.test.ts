import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../config/mailClient", () => ({ sendEmail: mail.send }));
vi.mock("../config/queue", () => ({ scrapeQueue: {}, appQueue: { upsertJobScheduler: vi.fn() } }));
import * as todos from "../controllers/todoController";
import { sendDueReminders } from "../services/todoService";
import { dueInstant, todayIn, todoExtras, withExtras } from "../utils/todos";
import { runTool } from "../ai/tools";

const page = (list: object[], extra: object = {}) => ({ id: 5, title: "Courses", icon: null, type: "TODO", text: JSON.stringify({ todos: list }), authorId: 7, lastEditorId: 7, last_update: new Date(), ...extra });

beforeEach(() => {
  resetDatabase();
  mail.send.mockReset().mockResolvedValue(undefined);
});

describe("to-do fields", () => {
  it("accepts the board status of a task (doing, or back to todo)", () => {
    expect(todoExtras({ status: "doing" })).toEqual({ status: "doing" });
    expect(withExtras({ id: "a", title: "T", description: "", completed: false, createdAt: "", status: "doing" }, todoExtras({ status: "todo" }))).not.toHaveProperty("status");
    expect(() => todoExtras({ status: "blocked" })).toThrow(/Statut invalide/);
  });

  it("validates due dates, priorities, parents and reminders", () => {
    expect(todoExtras({ due: "2026-12-01", priority: "high", parentId: "a1", remind: true })).toEqual({ due: "2026-12-01", priority: "high", parentId: "a1", remind: true });
    expect(todoExtras({ due: "2026-12-01T18:30" }).due).toBe("2026-12-01T18:30");
    expect(() => todoExtras({ due: "demain" })).toThrow("Échéance");
    expect(() => todoExtras({ priority: "urgent" })).toThrow("Priorité");
    expect(withExtras({ id: "x", title: "t", description: "", completed: false, createdAt: "", due: "2026-12-01", priority: "low" }, todoExtras({ due: null, priority: "high" }))).toEqual({ id: "x", title: "t", description: "", completed: false, createdAt: "", priority: "high" });
  });
  it("reads due times in the workspace time zone", () => {
    expect(dueInstant("2026-12-01", "Europe/Paris").toISOString()).toBe("2026-12-01T08:00:00.000Z");
    expect(dueInstant("2026-07-01T18:30", "Europe/Paris").toISOString()).toBe("2026-07-01T16:30:00.000Z");
    expect(dueInstant("2026-12-01T09:00", "UTC").toISOString()).toBe("2026-12-01T09:00:00.000Z");
    expect(todayIn(new Date("2026-11-29T23:30:00Z"), "Europe/Paris")).toBe("2026-11-30");
  });
});

describe("agenda and reminders", () => {
  it("lists open tasks with a due date or a high priority, with their page and parent", async () => {
    db.document.findMany.mockResolvedValue([page([
      { id: "a", title: "Pain", completed: false, due: "2026-11-30" },
      { id: "b", title: "Lait", completed: true, due: "2026-11-29" },
      { id: "c", title: "Banque", completed: false, priority: "high" },
      { id: "d", title: "Sans date", completed: false },
      { id: "e", title: "Baguette", completed: false, parentId: "a", due: "2026-11-30" },
    ])]);
    const { json } = await call(todos.getAgenda);
    expect(json.mock.calls[0][0].items.map((item: { todo: { id: string }; parentTitle: string | null }) => [item.todo.id, item.parentTitle])).toEqual([["a", null], ["c", null], ["e", "Pain"]]);
  });

  it("checks a task from the agenda, keeping a version", async () => {
    db.document.findFirst.mockResolvedValue(page([{ id: "a", title: "Pain", completed: false }, { id: "b", title: "Complet", completed: false, parentId: "a" }]));
    await call(todos.completeTodo, { completed: true }, { params: { documentId: "5", todoId: "a" } });
    expect(db.document.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ text: JSON.stringify({ todos: [{ id: "a", title: "Pain", completed: true }, { id: "b", title: "Complet", completed: true, parentId: "a" }] }) }) }));
    expect(db.documentHistory.create).toHaveBeenCalled();
    const ctx = await call(todos.completeTodo, {}, { params: { documentId: "5", todoId: "zz" } });
    expect(ctx.next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
  });

  it("sends each due reminder once, to the page's author, by email too", async () => {
    db.document.findMany.mockResolvedValue([page([
      { id: "a", title: "Appeler le garage", completed: false, due: "2026-11-29", remind: true },
      { id: "b", title: "Plus tard", completed: false, due: "2026-12-25", remind: true },
      { id: "c", title: "Fait", completed: true, due: "2026-11-01", remind: true },
      { id: "d", title: "Sans rappel", completed: false, due: "2026-11-01" },
    ])]);
    db.todoReminder.create.mockResolvedValueOnce({ id: 1 }).mockRejectedValueOnce(new Error("unique"));
    db.user.findUnique.mockResolvedValue({ email: "me@example.com" });
    expect(await sendDueReminders(new Date("2026-11-29T12:00:00Z"))).toBe(1);
    expect(db.todoReminder.create).toHaveBeenCalledWith({ data: { documentId: 5, todoId: "a", due: "2026-11-29" } });
    expect(db.notification.create).toHaveBeenCalledWith({ data: { userId: 7, title: "Rappel : Appeler le garage", body: "Courses · échéance le 2026-11-29", link: "/document/5" } });
    expect(mail.send).toHaveBeenCalledOnce();
    // Already recorded: not sent again.
    expect(await sendDueReminders(new Date("2026-11-29T12:00:00Z"))).toBe(0);
  });
});

describe("update_todos with the new fields", () => {
  it("adds a sub-task after its parent, with a due date and a reminder", async () => {
    db.document.findFirst.mockResolvedValue(page([{ id: "a", title: "Voyage", completed: false }, { id: "b", title: "Autre", completed: false }]));
    const ctx = { userId: 7, isAdmin: true, permissions: null, changed: new Set<number>() };
    const result = await runTool("update_todos", JSON.stringify({ id: 5, add: [{ title: "Billets", parentId: "a", due: "2026-12-01", remind: true, priority: "high" }], update: [{ id: "b", due: "2026-12-02" }] }), ctx);
    expect(result.ok).toBe(true);
    const saved = (result.output as { todos: { title: string; parentId?: string; due?: string; remind?: boolean; priority?: string }[] }).todos;
    expect(saved.map((todo) => todo.title)).toEqual(["Voyage", "Billets", "Autre"]);
    expect(saved[1]).toMatchObject({ parentId: "a", due: "2026-12-01", remind: true, priority: "high" });
    expect(saved[2].due).toBe("2026-12-02");
    expect(await runTool("update_todos", JSON.stringify({ id: 5, add: [{ title: "x", parentId: "nope" }] }), ctx)).toMatchObject({ ok: false, summary: expect.stringContaining("parente introuvable") });
  });
});

describe("quick add", () => {
  it("appends a task with its due date and priority, refusing empty ones", async () => {
    db.document.findFirst.mockResolvedValue(page([{ id: "a", title: "Pain", completed: false }]));
    db.documentHistory.findFirst.mockResolvedValue(null);
    const ctx = await call(todos.quickAddTodo, { title: "  Appeler Ana ", due: "2026-12-02", priority: "high", description: " https://youtu.be/x " }, { params: { documentId: "5" } });
    expect(ctx.res.status).toHaveBeenCalledWith(201);
    const saved = JSON.parse(db.document.update.mock.calls[0][0].data.text).todos;
    expect(saved.map((todo: { title: string }) => todo.title)).toEqual(["Pain", "Appeler Ana"]);
    expect(saved[1]).toMatchObject({ due: "2026-12-02", priority: "high", completed: false, description: "https://youtu.be/x" });
    expect((await call(todos.quickAddTodo, { title: " " }, { params: { documentId: "5" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    expect((await call(todos.quickAddTodo, { title: "x", due: "demain" }, { params: { documentId: "5" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });
});
