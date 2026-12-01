import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const notifications = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("../services/notificationService", () => notifications);
const storage = vi.hoisted(() => ({ storeFile: vi.fn(), removeFile: vi.fn() }));
vi.mock("../utils/documentFileStorage", async (original) => ({ ...(await original<typeof import("../utils/documentFileStorage")>()), ...storage }));
import * as comments from "../controllers/commentController";
import * as files from "../controllers/documentFileController";
import { documentFileUpload } from "../middlewares/documentFileUpload";

const FILE = "0e7f6d2a-1b3c-4d5e-8f90-123456789abc";

beforeEach(() => {
  resetDatabase();
  notifications.notify.mockReset().mockResolvedValue(undefined);
  storage.storeFile.mockReset().mockResolvedValue(undefined);
  storage.removeFile.mockReset().mockResolvedValue(undefined);
});

describe("comments", () => {
  it("lists a page's threads and the people that can be mentioned", async () => {
    db.comment.findMany.mockResolvedValue([{ id: 1 }]);
    expect((await call(comments.getComments, {}, { query: { documentId: "3" } })).json).toHaveBeenCalledWith([{ id: 1 }]);
    db.user.findMany.mockResolvedValue([{ id: 7, username: "admin" }]);
    expect((await call(comments.getMentionable)).json).toHaveBeenCalledWith([{ id: 7, username: "admin" }]);
    db.comment.findMany.mockRejectedValue(new Error("db"));
    expect((await call(comments.getComments, {}, { query: { documentId: "3" } })).next).toHaveBeenCalled();
    db.user.findMany.mockRejectedValue(new Error("db"));
    expect((await call(comments.getMentionable)).next).toHaveBeenCalled();
  });

  it("answers a thread: reopens it and notifies its people once", async () => {
    db.comment.findUnique.mockResolvedValue({ id: 1, parentId: null, documentId: 3 });
    db.document.findFirst.mockResolvedValue({ id: 3, title: "" });
    db.comment.create.mockResolvedValue({ id: 2, body: "x".repeat(250), documentId: 3, parentId: 1 });
    db.user.findMany.mockResolvedValue([]);
    db.comment.findMany.mockResolvedValue([{ authorId: 8 }, { authorId: 8 }, { authorId: null }, { authorId: 7 }]);
    const reply = await call(comments.createComment, { body: "Réponse", parentId: 1 });
    expect(reply.status).toHaveBeenCalledWith(201);
    expect(db.comment.updateMany).toHaveBeenCalledWith({ where: { id: 1, resolved_at: { not: null } }, data: { resolved_at: null } });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify.mock.calls[0][1]).toMatchObject({ title: expect.stringContaining("Sans titre"), body: expect.stringMatching(/…$/) });
    db.comment.findUnique.mockResolvedValue({ id: 2, parentId: 1, documentId: 3 });
    expect((await call(comments.createComment, { body: "x", parentId: 2 })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Fil de discussion introuvable." }));
  });

  it("edits, resolves and deletes with the right person", async () => {
    db.comment.findUnique.mockResolvedValue({ id: 1, parentId: null, authorId: 8 });
    expect((await call(comments.updateComment, { body: "x" }, { params: { id: "1" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    db.comment.update.mockImplementation(async ({ data }: { data: object }) => data);
    await call(comments.updateComment, { resolved: true }, { params: { id: "1" } });
    expect(db.comment.update.mock.calls[0][0].data.resolved_at).toBeInstanceOf(Date);
    await call(comments.updateComment, { resolved: false }, { params: { id: "1" } });
    expect(db.comment.update.mock.calls[1][0].data.resolved_at).toBeNull();
    db.comment.findUnique.mockResolvedValue({ id: 2, parentId: 1, authorId: 7 });
    expect((await call(comments.updateComment, { resolved: true }, { params: { id: "2" } })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Seul un fil se résout." }));
    db.comment.findUnique.mockResolvedValue(null);
    expect((await call(comments.updateComment, {}, { params: { id: "9" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect((await call(comments.deleteComment, {}, { params: { id: "9" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    db.comment.findUnique.mockResolvedValue({ id: 2, parentId: 1, authorId: 8 });
    expect((await call(comments.deleteComment, {}, { params: { id: "2" }, user: { id: 7, role: "USER", username: "u" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
  });
});

describe("page attachments: edge cases", () => {
  const file = { buffer: Buffer.from("%PDF-1.4"), originalname: "", mimetype: "application/pdf", size: 8 };

  it("refuses bad pages and empty uploads, and cleans a file it could not record", async () => {
    expect((await call(files.uploadDocumentFile, {}, { params: { id: "x" } })).status).toHaveBeenCalledWith(400);
    db.document.findFirst.mockResolvedValue(null);
    expect((await call(files.uploadDocumentFile, {}, { params: { id: "3" } })).status).toHaveBeenCalledWith(404);
    db.document.findFirst.mockResolvedValue({ id: 3, type: "TODO" });
    expect((await call(files.uploadDocumentFile, {}, { params: { id: "3" } })).status).toHaveBeenCalledWith(400);
    db.document.findFirst.mockResolvedValue({ id: 3, type: "TEXT" });
    expect((await call(files.uploadDocumentFile, {}, { params: { id: "3" } })).status).toHaveBeenCalledWith(400);
    db.documentFile.create.mockImplementation(async ({ data }: { data: object }) => data);
    const saved = await call(files.uploadDocumentFile, {}, { params: { id: "3" }, file });
    expect(saved.json.mock.calls[0][0]).toMatchObject({ filename: "fichier", mimeType: "application/pdf" });
    db.documentFile.create.mockRejectedValue(new Error("db"));
    const failed = await call(files.uploadDocumentFile, {}, { params: { id: "3" }, file });
    expect(storage.removeFile).toHaveBeenCalled();
    expect(failed.next).toHaveBeenCalled();
  });

  it("serves files: bad ids, missing ones, downloads of PDFs, and send errors", async () => {
    expect((await call(files.getDocumentFile, {}, { params: { id: "3", fileId: "nope" } })).status).toHaveBeenCalledWith(400);
    db.documentFile.findUnique.mockResolvedValue({ id: FILE, documentId: 4, filename: "a.pdf", mimeType: "application/pdf", document: { public: false, deleted_at: null } });
    expect((await call(files.getDocumentFile, {}, { params: { id: "3", fileId: FILE } })).status).toHaveBeenCalledWith(404);
    db.documentFile.findUnique.mockResolvedValue({ id: FILE, documentId: 3, filename: "a.pdf", mimeType: "application/pdf", document: { public: true, deleted_at: null } });
    const download = await call(files.getDocumentFile, {}, { params: { id: "3", fileId: FILE }, query: { download: "1" } });
    expect(download.set.mock.calls[0][0]["Content-Disposition"]).toMatch(/^attachment;/);
    const callback = download.sendFile.mock.calls[0][1] as (error?: Error) => void;
    callback(Object.assign(new Error("gone"), { code: "ENOENT" }));
    expect(download.status).toHaveBeenCalledWith(404);
    callback(new Error("io"));
    expect(download.next).toHaveBeenCalledWith(expect.objectContaining({ message: "io" }));
    callback();
  });

  it("answers 400 or 413 when the multipart upload fails", async () => {
    const res = { status: vi.fn(), json: vi.fn() };
    res.status.mockReturnValue(res);
    const next = vi.fn();
    const { Readable } = await import("node:stream");
    const req = Object.assign(Readable.from([Buffer.from("not multipart")]), { headers: { "content-type": "multipart/form-data; boundary=x", "content-length": "13" } });
    documentFileUpload(req as never, res as never, next);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(res.status.mock.calls.length + next.mock.calls.length).toBeGreaterThan(0);
  });
});
