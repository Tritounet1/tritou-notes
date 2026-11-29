import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/mailClient", () => ({ sendEmail: vi.fn() }));
import * as comments from "../controllers/commentController";

beforeEach(() => {
  resetDatabase();
  db.document.findFirst.mockResolvedValue({ id: 3, title: "Plan" });
  db.comment.create.mockImplementation(async ({ data }: { data: { body: string; quote: string | null; parent?: { connect: { id: number } } } }) => ({ id: 50, documentId: 3, parentId: data.parent?.connect.id ?? null, body: data.body, quote: data.quote }));
  db.user.findMany.mockResolvedValue([]);
});

describe("comments", () => {
  it("comments a passage and notifies the people mentioned (not the author)", async () => {
    db.user.findMany.mockResolvedValue([{ id: 9, username: "Ana" }, { id: 7, username: "me" }]);
    const ctx = await call(comments.createComment, { documentId: 3, quote: "  le budget ", body: "@ana @me @inconnu tu valides ?" });
    expect(ctx.res.status).toHaveBeenCalledWith(201);
    expect(db.comment.create.mock.calls[0][0].data).toMatchObject({ body: "@ana @me @inconnu tu valides ?", quote: "le budget" });
    expect(db.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { username: { in: ["ana", "me", "inconnu"], mode: "insensitive" } } }));
    expect(db.notification.create).toHaveBeenCalledTimes(1);
    expect(db.notification.create.mock.calls[0][0].data).toMatchObject({ userId: 9, link: "/document/3?comment=50" });
  });

  it("replies in a thread: reopens it and notifies its participants", async () => {
    db.comment.findUnique.mockResolvedValue({ id: 40, documentId: 3, parentId: null });
    db.comment.findMany.mockResolvedValue([{ authorId: 11 }, { authorId: 7 }, { authorId: 11 }]);
    await call(comments.createComment, { parentId: 40, body: "D’accord", quote: "ignored" });
    expect(db.comment.create.mock.calls[0][0].data).toMatchObject({ quote: null, parent: { connect: { id: 40 } } });
    expect(db.comment.updateMany).toHaveBeenCalledWith({ where: { id: 40, resolved_at: { not: null } }, data: { resolved_at: null } });
    expect(db.notification.create).toHaveBeenCalledTimes(1);
    expect(db.notification.create.mock.calls[0][0].data).toMatchObject({ userId: 11, link: "/document/3?comment=40" });
  });

  it("refuses empty comments and replies to replies", async () => {
    expect((await call(comments.createComment, { documentId: 3, body: "  " })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    db.comment.findUnique.mockResolvedValue({ id: 41, documentId: 3, parentId: 40 });
    expect((await call(comments.createComment, { parentId: 41, body: "x" })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });

  it("lets anyone resolve a thread, only its author edit a comment, its author or an admin delete it", async () => {
    db.comment.findUnique.mockResolvedValue({ id: 40, authorId: 11, parentId: null });
    await call(comments.updateComment, { resolved: true }, { params: { id: "40" } });
    expect(db.comment.update.mock.calls[0][0].data.resolved_at).toBeInstanceOf(Date);
    expect((await call(comments.updateComment, { body: "changé" }, { params: { id: "40" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    const member = { id: 7, username: "me", role: "USER" };
    expect((await call(comments.deleteComment, {}, { params: { id: "40" }, user: member })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    await call(comments.deleteComment, {}, { params: { id: "40" }, user: { id: 1, username: "admin", role: "ADMIN" } });
    expect(db.comment.delete).toHaveBeenCalledWith({ where: { id: 40 } });
  });
});
