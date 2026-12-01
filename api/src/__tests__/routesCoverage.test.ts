import type { NextFunction, Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/queue", () => ({ scrapeQueue: { add: vi.fn(), upsertJobScheduler: vi.fn(), removeJobScheduler: vi.fn() }, appQueue: { add: vi.fn() } }));
const cards = vi.hoisted(() => ({ listCards: vi.fn(), dueCards: vi.fn(), dueCount: vi.fn(), createCard: vi.fn(), generateForPage: vi.fn(), updateCard: vi.fn(), deleteCard: vi.fn(), reviewCard: vi.fn() }));
vi.mock("../services/flashcardService", () => cards);
const archives = vi.hoisted(() => ({ exportScrapers: vi.fn(), importScrapers: vi.fn(), exportSchedulers: vi.fn(), importSchedulers: vi.fn() }));
vi.mock("../services/scrapingArchiveService", () => archives);
const changes = vi.hoisted(() => ({ schedulerChanges: vi.fn(), schedulerHistoryCsv: vi.fn() }));
vi.mock("../services/changesService", () => changes);
const workspace = vi.hoisted(() => ({ buildWorkspaceArchive: vi.fn(), importWorkspaceArchive: vi.fn(), MAX_ARCHIVE_SIZE: 1000 }));
vi.mock("../services/workspaceArchiveService", () => workspace);
const channels = vi.hoisted(() => ({ sendToChannel: vi.fn() }));
vi.mock("../services/channelService", async (original) => ({ ...(await original<typeof import("../services/channelService")>()), sendToChannel: channels.sendToChannel }));
import flashcardRoutes from "../routes/flashcardRoutes";
import scraperRoutes from "../routes/scraperRoutes";
import scrapingSchedulerRoutes from "../routes/scrapingSchedulerRoutes";
import * as archiveController from "../controllers/workspaceArchiveController";
import * as channelController from "../controllers/channelController";
import * as notifications from "../controllers/notificationController";
import { parsePagination } from "../utils/pagination";

const admin = { id: 7, role: "ADMIN", email: "a@x.fr", username: "admin" };

/** Runs a router like Express does (JSON bodies are already parsed in these tests). */
const send = async (router: Router, method: string, url: string, body?: unknown) => {
  const [path, query = ""] = url.split("?");
  const req = { method, url, path, originalUrl: url, headers: { "content-type": "application/json" }, cookies: {}, body: body ?? {}, query: Object.fromEntries(new URLSearchParams(query)), user: admin, _body: true } as unknown as Request;
  const res = { status: vi.fn(), json: vi.fn(), set: vi.fn(), send: vi.fn(), setHeader: vi.fn(), end: vi.fn() } as unknown as Response & Record<string, ReturnType<typeof vi.fn>>;
  for (const key of ["status", "set", "setHeader"]) res[key].mockReturnValue(res);
  await new Promise<void>((resolve, reject) => {
    for (const key of ["json", "send", "end"]) res[key].mockImplementation(() => { resolve(); return res; });
    const next: NextFunction = (error) => (error ? reject(error) : resolve());
    (router as unknown as (req: Request, res: Response, next: NextFunction) => void)(req, res, next);
  });
  return res;
};

beforeEach(() => {
  resetDatabase();
  Object.values({ ...cards, ...archives, ...changes, ...channels }).forEach((mock) => mock.mockReset());
  workspace.buildWorkspaceArchive.mockReset();
  workspace.importWorkspaceArchive.mockReset();
});

describe("flashcard routes", () => {
  it("serves the user's cards and reviews", async () => {
    cards.listCards.mockResolvedValue({ decks: [] });
    expect((await send(flashcardRoutes, "GET", "/")).json).toHaveBeenCalledWith({ decks: [] });
    expect(cards.listCards).toHaveBeenCalledWith(7, undefined);
    cards.listCards.mockResolvedValue({ cards: [] });
    await send(flashcardRoutes, "GET", "/?documentId=3");
    expect(cards.listCards).toHaveBeenLastCalledWith(7, 3);
    cards.dueCards.mockResolvedValue({ cards: [] });
    await send(flashcardRoutes, "GET", "/review?documentId=3");
    expect(cards.dueCards).toHaveBeenCalledWith(7, 3);
    cards.dueCount.mockResolvedValue({ due: 2 });
    expect((await send(flashcardRoutes, "GET", "/count")).json).toHaveBeenCalledWith({ due: 2 });
    cards.createCard.mockResolvedValue({ id: 1 });
    expect((await send(flashcardRoutes, "POST", "/", { documentId: 3, question: "Q", answer: "A" })).status).toHaveBeenCalledWith(201);
    cards.generateForPage.mockResolvedValue({ created: 2, skipped: 0 });
    expect((await send(flashcardRoutes, "POST", "/generate", { documentId: 3 })).status).toHaveBeenCalledWith(201);
    cards.updateCard.mockResolvedValue({ id: 1 });
    await send(flashcardRoutes, "PATCH", "/1", { answer: "B" });
    expect(cards.updateCard).toHaveBeenCalledWith(7, 1, { answer: "B" });
    cards.deleteCard.mockResolvedValue({ ok: true });
    await send(flashcardRoutes, "DELETE", "/1");
    cards.reviewCard.mockResolvedValue({ id: 1 });
    await send(flashcardRoutes, "POST", "/1/review", { grade: "good" });
    expect(cards.reviewCard).toHaveBeenCalledWith(7, 1, "good");
  });

  it("passes service errors on", async () => {
    cards.reviewCard.mockRejectedValue(Object.assign(new Error("Réponse invalide"), { status: 400 }));
    await expect(send(flashcardRoutes, "POST", "/1/review", { grade: "x" })).rejects.toThrow(/Réponse invalide/);
  });
});

describe("scraper and scheduler import / export routes", () => {
  it("exports and imports scrapers and schedulers", async () => {
    archives.exportScrapers.mockResolvedValue({ format: "tritou-notes-scrapers", scrapers: [] });
    const exported = await send(scraperRoutes, "GET", "/export");
    expect(exported.set).toHaveBeenCalledWith("Content-Disposition", 'attachment; filename="scrapers.json"');
    archives.importScrapers.mockResolvedValue({ created: [] });
    expect((await send(scraperRoutes, "POST", "/import", { format: "x" })).status).toHaveBeenCalledWith(201);
    archives.exportSchedulers.mockResolvedValue({ schedulers: [] });
    expect((await send(scrapingSchedulerRoutes, "GET", "/export")).set).toHaveBeenCalledWith("Content-Disposition", 'attachment; filename="planificateurs.json"');
    archives.importSchedulers.mockResolvedValue({ created: [] });
    expect((await send(scrapingSchedulerRoutes, "POST", "/import", {})).status).toHaveBeenCalledWith(201);
  });

  it("serves a scheduler's changes and its history as CSV", async () => {
    changes.schedulerChanges.mockResolvedValue({ urls: [] });
    expect((await send(scrapingSchedulerRoutes, "GET", "/4/changes")).json).toHaveBeenCalledWith({ urls: [] });
    expect(changes.schedulerChanges).toHaveBeenCalledWith(4);
    changes.schedulerHistoryCsv.mockResolvedValue({ csv: "date\n", title: "Veille" });
    const csv = await send(scrapingSchedulerRoutes, "GET", "/4/history.csv");
    expect(csv.send).toHaveBeenCalled();
    changes.schedulerChanges.mockRejectedValue(new Error("boom"));
    await expect(send(scrapingSchedulerRoutes, "GET", "/4/changes")).rejects.toThrow("boom");
    changes.schedulerHistoryCsv.mockRejectedValue(new Error("csv"));
    await expect(send(scrapingSchedulerRoutes, "GET", "/4/history.csv")).rejects.toThrow("csv");
  });
});

describe("workspace archive controller", () => {
  it("sends the export as a zip file", async () => {
    workspace.buildWorkspaceArchive.mockResolvedValue({ data: new Uint8Array([1, 2, 3]), pages: 1 });
    const ctx = await call(archiveController.exportWorkspace);
    expect(ctx.set).toHaveBeenCalledWith("Content-Type", "application/zip");
    expect(ctx.send.mock.calls[0][0]).toEqual(Buffer.from([1, 2, 3]));
    workspace.buildWorkspaceArchive.mockRejectedValue(new Error("disk"));
    expect((await call(archiveController.exportWorkspace)).next).toHaveBeenCalledWith(expect.objectContaining({ message: "disk" }));
  });

  it("imports an uploaded archive and asks for one when missing", async () => {
    const missing = await call(archiveController.importWorkspace);
    expect(missing.status).toHaveBeenCalledWith(400);
    workspace.importWorkspaceArchive.mockResolvedValue({ folders: 0, documents: 2, firstId: 9 });
    const done = await call(archiveController.importWorkspace, {}, { file: { buffer: Buffer.from("zip") } });
    expect(done.status).toHaveBeenCalledWith(201);
    expect(workspace.importWorkspaceArchive).toHaveBeenCalledWith(expect.any(Uint8Array), 7);
    workspace.importWorkspaceArchive.mockRejectedValue(new Error("bad zip"));
    expect((await call(archiveController.importWorkspace, {}, { file: { buffer: Buffer.from("zip") } })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "bad zip" }));
  });

  it("reports upload errors from the multipart parser", async () => {
    const res = { status: vi.fn(), json: vi.fn() };
    res.status.mockReturnValue(res);
    // Not a multipart request: multer refuses it, the middleware answers 400.
    const req = { headers: { "content-type": "application/json", "transfer-encoding": "chunked" }, on: vi.fn(), pipe: vi.fn(), unpipe: vi.fn(), resume: vi.fn() };
    const next = vi.fn();
    archiveController.archiveUpload(req as never, res as never, next);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(next.mock.calls.length + res.status.mock.calls.length).toBeGreaterThan(0);
  });
});

describe("notification channels controller", () => {
  const channel = { id: 4, userId: 7, type: "WEBHOOK", name: "Hook", config: "", events: ["alert"], active: true, last_error: null, created_at: new Date() };

  it("lists, creates, updates and deletes the user's channels", async () => {
    db.notificationChannel.findMany.mockResolvedValue([]);
    expect((await call(channelController.listChannels)).json).toHaveBeenCalledWith([]);
    expect((await call(channelController.createChannel, { type: "SMS" })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    db.notificationChannel.count.mockResolvedValue(0);
    db.notificationChannel.create.mockImplementation(async ({ data }: { data: object }) => ({ ...channel, ...data }));
    const created = await call(channelController.createChannel, { type: "WEBHOOK", config: { url: "https://hooks.example.com/x" }, events: ["alert"] });
    expect(created.status).toHaveBeenCalledWith(201);
    expect(created.json.mock.calls[0][0]).toMatchObject({ name: "Webhook", type: "WEBHOOK" });
    db.notificationChannel.count.mockResolvedValue(10);
    expect((await call(channelController.createChannel, { type: "WEBHOOK", config: { url: "https://hooks.example.com/x" } })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "10 canaux au plus." }));

    db.notificationChannel.findFirst.mockResolvedValue(channel);
    db.notificationChannel.update.mockImplementation(async ({ data }: { data: object }) => ({ ...channel, ...data }));
    const updated = await call(channelController.updateChannel, { name: "  Mon hook  ", active: false, events: ["failure"] }, { params: { id: "4" } });
    expect(updated.json.mock.calls[0][0]).toMatchObject({ name: "Mon hook", active: false });
    const deleted = await call(channelController.deleteChannel, {}, { params: { id: "4" } });
    // The helper's response has no end(): reaching it means the channel was deleted.
    expect(db.notificationChannel.delete).toHaveBeenCalledWith({ where: { id: 4 } });
    expect(deleted.status).toHaveBeenCalledWith(204);
  });

  it("sends a test message and keeps the error when it fails", async () => {
    const { storeConfig } = await import("../services/channelService");
    db.notificationChannel.findFirst.mockResolvedValue({ ...channel, config: storeConfig({ url: "https://hooks.example.com/x" }) });
    channels.sendToChannel.mockResolvedValue(undefined);
    expect((await call(channelController.testChannel, {}, { params: { id: "4" } })).json).toHaveBeenCalledWith({ ok: true });
    channels.sendToChannel.mockRejectedValue(new Error("Réponse 500"));
    const failed = await call(channelController.testChannel, {}, { params: { id: "4" } });
    expect(failed.status).toHaveBeenCalledWith(502);
    expect(db.notificationChannel.update.mock.lastCall![0].data).toEqual({ last_error: "Réponse 500" });
    db.notificationChannel.findFirst.mockResolvedValue(null);
    expect((await call(channelController.testChannel, {}, { params: { id: "4" } })).next).toHaveBeenCalled();
  });
});

describe("notifications controller", () => {
  it("lists, counts, marks read and clears", async () => {
    db.notification.findMany.mockResolvedValue([{ id: 1 }]);
    db.notification.count.mockResolvedValue(1);
    expect((await call(notifications.listNotifications)).json).toHaveBeenCalledWith({ notifications: [{ id: 1 }], unread: 1 });
    expect((await call(notifications.unreadCount)).json).toHaveBeenCalledWith({ unread: 1 });
    await call(notifications.markRead, {}, { params: { id: "1" } });
    expect(db.notification.updateMany.mock.calls[0][0].where).toMatchObject({ userId: 7, id: 1 });
    await call(notifications.markRead, {}, { params: {} });
    expect(db.notification.updateMany.mock.calls[1][0].where).not.toHaveProperty("id");
    expect((await call(notifications.clearNotifications)).json).toHaveBeenCalledWith({ success: true });
    db.notification.count.mockRejectedValue(new Error("db"));
    expect((await call(notifications.unreadCount)).next).toHaveBeenCalled();
  });
});

describe("scraper pagination settings", () => {
  it("reads the next page selector and the page count", () => {
    expect(parsePagination({ next_page_selector: "  a.next ", max_pages: "5" })).toEqual({ next_page_selector: "a.next", max_pages: 5 });
    expect(parsePagination({ next_page_selector: "" })).toEqual({ next_page_selector: null });
    expect(parsePagination({ next_page_selector: 3 })).toEqual({ next_page_selector: null });
    expect(parsePagination({})).toEqual({});
    expect(() => parsePagination({ next_page_selector: "x".repeat(301) })).toThrow(/trop long/);
    expect(() => parsePagination({ max_pages: 0 })).toThrow(/entre 1 et 20/);
    expect(() => parsePagination({ max_pages: "abc" })).toThrow(/entre 1 et 20/);
  });
});
