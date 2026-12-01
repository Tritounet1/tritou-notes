import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/queue", () => ({ scrapeQueue: { add: vi.fn() }, appQueue: { add: vi.fn(), upsertJobScheduler: vi.fn(), removeJobScheduler: vi.fn() } }));
vi.mock("../config/mailClient", () => ({ sendEmail: vi.fn() }));
const schedules = vi.hoisted(() => ({ createAiSchedule: vi.fn(), updateAiSchedule: vi.fn(), deleteAiSchedule: vi.fn(), runAiScheduleNow: vi.fn(), runAiSchedule: vi.fn() }));
vi.mock("../services/aiScheduleService", () => schedules);
const feed = vi.hoisted(() => ({ linkDatabase: vi.fn(), syncDatabase: vi.fn(), syncDatabasesOf: vi.fn() }));
vi.mock("../services/databaseFeedService", () => feed);
const search = vi.hoisted(() => ({ semanticSearch: vi.fn(), indexPage: vi.fn(), syncIndex: vi.fn() }));
vi.mock("../services/semanticService", async (original) => ({ ...(await original<typeof import("../services/semanticService")>()), ...search }));
const searchPages = vi.hoisted(() => vi.fn());
vi.mock("../services/searchService", async (original) => ({ ...(await original<typeof import("../services/searchService")>()), searchPages }));
const alerts = vi.hoisted(() => ({ evaluateAlerts: vi.fn() }));
vi.mock("../services/alertService", async (original) => ({ ...(await original<typeof import("../services/alertService")>()), evaluateAlerts: alerts.evaluateAlerts }));
const notifications = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("../services/notificationService", () => notifications);
const todos = vi.hoisted(() => ({ sendDueReminders: vi.fn() }));
vi.mock("../services/todoService", async (original) => ({ ...(await original<typeof import("../services/todoService")>()), sendDueReminders: todos.sendDueReminders }));
import * as alertController from "../controllers/alertController";
import * as aiSchedules from "../controllers/aiScheduleController";
import * as templates from "../controllers/templateController";
import * as todoController from "../controllers/todoController";
import * as shortcuts from "../controllers/shortcutController";
import { appJobHandlers, notifyFailures } from "../jobs/appWorker";

beforeEach(() => {
  resetDatabase();
  for (const group of [schedules, feed, search, alerts, notifications, todos]) Object.values(group).forEach((mock) => mock.mockReset());
  searchPages.mockReset();
});

describe("alert controller", () => {
  const alert = { id: 3, userId: 7, schedulerId: 2, field: "price", operator: "BELOW", value: "100", email: true, active: true, last_state: { a: 1 } };

  it("lists the user's alerts with a label, for one scheduler or all", async () => {
    db.schedulerAlert.findMany.mockResolvedValue([alert]);
    const all = await call(alertController.listAlerts, {}, { query: {} });
    expect(all.json.mock.calls[0][0][0]).toMatchObject({ id: 3, label: expect.any(String), last_state: undefined });
    await call(alertController.listAlerts, {}, { query: { schedulerId: "2" } });
    expect(db.schedulerAlert.findMany.mock.calls[1][0].where).toEqual({ userId: 7, schedulerId: 2 });
  });

  it("creates, updates (resetting a changed condition) and deletes alerts", async () => {
    db.scrapingScheduler.findUnique.mockResolvedValue(null);
    expect((await call(alertController.createAlert, { schedulerId: 9, field: "price", operator: "BELOW", value: "5" })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    db.scrapingScheduler.findUnique.mockResolvedValue({ id: 2 });
    db.schedulerAlert.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 3, ...data }));
    expect((await call(alertController.createAlert, { schedulerId: 2, field: "price", operator: "BELOW", value: "5" })).status).toHaveBeenCalledWith(201);
    db.schedulerAlert.findFirst.mockResolvedValue(alert);
    db.schedulerAlert.update.mockImplementation(async ({ data }: { data: object }) => ({ ...alert, ...data }));
    await call(alertController.updateAlert, { value: "80" }, { params: { id: "3" } });
    expect(db.schedulerAlert.update.mock.calls[0][0].data).toHaveProperty("last_state");
    await call(alertController.updateAlert, { field: "price", operator: "BELOW", value: "100", email: false }, { params: { id: "3" } });
    expect(db.schedulerAlert.update.mock.calls[1][0].data).not.toHaveProperty("last_state");
    expect((await call(alertController.deleteAlert, {}, { params: { id: "3" } })).json).toHaveBeenCalledWith({ success: true });
    db.schedulerAlert.findFirst.mockResolvedValue(null);
    expect((await call(alertController.deleteAlert, {}, { params: { id: "3" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
  });
});

describe("assistant schedules controller", () => {
  it("lists, creates, updates, deletes and runs schedules", async () => {
    db.aiSchedule.findMany.mockResolvedValue([{ id: 1 }]);
    expect((await call(aiSchedules.listAiSchedules)).json).toHaveBeenCalledWith([{ id: 1 }]);
    schedules.createAiSchedule.mockResolvedValue({ id: 1 });
    expect((await call(aiSchedules.postAiSchedule, { prompt: "x" })).status).toHaveBeenCalledWith(201);
    schedules.updateAiSchedule.mockResolvedValue({ id: 1 });
    await call(aiSchedules.patchAiSchedule, { active: false }, { params: { id: "1" } });
    expect(schedules.updateAiSchedule).toHaveBeenCalledWith(7, 1, { active: false });
    expect((await call(aiSchedules.removeAiSchedule, {}, { params: { id: "1" } })).json).toHaveBeenCalledWith({ success: true });
    expect((await call(aiSchedules.runAiScheduleRoute, {}, { params: { id: "1" } })).status).toHaveBeenCalledWith(202);
    schedules.runAiScheduleNow.mockRejectedValue(new Error("busy"));
    expect((await call(aiSchedules.runAiScheduleRoute, {}, { params: { id: "1" } })).next).toHaveBeenCalled();
    db.aiSchedule.findMany.mockRejectedValue(new Error("db"));
    expect((await call(aiSchedules.listAiSchedules)).next).toHaveBeenCalled();
  });
});

describe("templates and the page of the day", () => {
  it("lists templates and fills an empty page", async () => {
    const res = await call(async (req, res) => templates.getTemplates(req, res));
    expect(res.json.mock.calls[0][0].length).toBeGreaterThan(0);
    expect((await call(templates.applyTemplate, { template: "nope" }, { params: { id: "3" } })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Modèle inconnu." }));
    db.document.findFirst.mockResolvedValue(null);
    expect((await call(templates.applyTemplate, { template: "meeting" }, { params: { id: "3" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
  });

  it("links and syncs a database through the feed service", async () => {
    expect((await call(templates.linkDatabaseRoute, { schedulerId: "x" }, { params: { id: "4" } })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Planificateur invalide." }));
    feed.linkDatabase.mockResolvedValue({ ok: true });
    await call(templates.linkDatabaseRoute, { schedulerId: null }, { params: { id: "4" } });
    expect(feed.linkDatabase).toHaveBeenCalledWith(4, null, 7);
    await call(templates.linkDatabaseRoute, { schedulerId: 2 }, { params: { id: "4" } });
    expect(feed.linkDatabase).toHaveBeenLastCalledWith(4, 2, 7);
    feed.syncDatabase.mockResolvedValue({ rows: 3 });
    expect((await call(templates.syncDatabaseRoute, {}, { params: { id: "4" } })).json).toHaveBeenCalledWith({ rows: 3 });
    feed.syncDatabase.mockRejectedValue(new Error("feed"));
    expect((await call(templates.syncDatabaseRoute, {}, { params: { id: "4" } })).next).toHaveBeenCalled();
  });

  it("opens today's page when it already exists", async () => {
    db.document.findFirst.mockResolvedValueOnce({ id: 20, title: "Journal", text: "" }).mockResolvedValueOnce({ id: 21 });
    expect((await call(templates.openDailyPage)).json).toHaveBeenCalledWith({ id: 21, created: false });
    db.document.findFirst.mockRejectedValue(new Error("db"));
    expect((await call(templates.openDailyPage)).next).toHaveBeenCalled();
  });
});

describe("to-do controller", () => {
  it("lists to-do pages and reports errors", async () => {
    db.document.findMany.mockResolvedValue([{ id: 5, title: "Courses", icon: null }]);
    expect((await call(todoController.listTodoPages)).json).toHaveBeenCalledWith([{ id: 5, title: "Courses", icon: null }]);
    db.document.findMany.mockRejectedValue(new Error("db"));
    expect((await call(todoController.listTodoPages)).next).toHaveBeenCalled();
    expect((await call(todoController.getAgenda)).next).toHaveBeenCalled();
  });
});

describe("search controller", () => {
  it("searches content and meaning, skipping short semantic queries", async () => {
    searchPages.mockResolvedValue([{ id: 1 }]);
    expect((await call(shortcuts.searchDocuments, {}, { query: { q: "budget" } })).json).toHaveBeenCalledWith([{ id: 1 }]);
    searchPages.mockRejectedValue(new Error("db"));
    expect((await call(shortcuts.searchDocuments, {}, { query: { q: "budget" } })).next).toHaveBeenCalled();
    expect((await call(shortcuts.semanticDocuments, {}, { query: { q: "ab" } })).json).toHaveBeenCalledWith([]);
    search.semanticSearch.mockResolvedValue([{ id: 2 }]);
    expect((await call(shortcuts.semanticDocuments, {}, { query: { q: "réseau" } })).json).toHaveBeenCalledWith([{ id: 2 }]);
    search.semanticSearch.mockRejectedValue(new Error("model"));
    expect((await call(shortcuts.semanticDocuments, {}, { query: { q: "réseau" } })).next).toHaveBeenCalled();
  });
});

describe("app worker jobs", () => {
  const job = (data: object) => ({ data }) as never;

  it("runs the scheduler, reminder, embedding and assistant jobs", async () => {
    alerts.evaluateAlerts.mockResolvedValue(1);
    feed.syncDatabasesOf.mockResolvedValue(2);
    db.scrapingScheduler.findUnique.mockResolvedValue({ title: "Veille" });
    db.user.findMany.mockResolvedValue([{ id: 1 }]);
    db.schedulerAlert.findMany.mockResolvedValue([{ userId: 7 }]);
    expect(await appJobHandlers["scheduler-run"](job({ schedulerId: 4, newlyFailing: [{ id: 1, url: "https://a.fr", error: "timeout" }] }))).toEqual({ alerts: 1, failing: 1, databases: 2 });
    expect(notifications.notify).toHaveBeenCalledTimes(2);
    expect(notifications.notify.mock.calls[0][1]).toMatchObject({ kind: "failure", body: "https://a.fr : timeout" });
    todos.sendDueReminders.mockResolvedValue(3);
    expect(await appJobHandlers["todo-reminders"](job({}))).toEqual({ sent: 3 });
    search.indexPage.mockResolvedValue(4);
    expect(await appJobHandlers["embed-page"](job({ documentId: "9" }))).toEqual({ embedded: 4 });
    expect(search.indexPage).toHaveBeenCalledWith(9);
    search.syncIndex.mockResolvedValue(5);
    expect(await appJobHandlers["embed-sync"](job({}))).toEqual({ embedded: 5 });
    schedules.runAiSchedule.mockResolvedValue("ok");
    expect(await appJobHandlers["ai-schedule"](job({ aiScheduleId: 2 }))).toEqual({ result: "ok" });
  });

  it("notifies nobody about a scheduler that is gone", async () => {
    db.scrapingScheduler.findUnique.mockResolvedValue(null);
    await notifyFailures(4, [{ id: 1, url: "https://a.fr", error: "" }]);
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});
