import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
import * as documents from "../controllers/documentController";

beforeEach(() => {
  resetDatabase();
  db.document.findFirst.mockResolvedValue({ id: 12, title: "T", text: "x", public: false, last_update: new Date(), lastEditorId: 3, authorId: 3 });
});

describe("page icon and cover", () => {
  it("stores an emoji icon and a cover preset or https image, without a new version", async () => {
    await call(documents.updateDocument, { icon: "🍋", cover: "sunset" });
    expect(db.document.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ icon: "🍋", cover: "sunset" }) }));
    expect(db.documentHistory.create).not.toHaveBeenCalled();
    await call(documents.updateDocument, { cover: "https://images.example/a.jpg" });
    expect(db.document.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ cover: "https://images.example/a.jpg" }) }));
    await call(documents.updateDocument, { icon: null, cover: "" });
    expect(db.document.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ icon: null, cover: null }) }));
  });
  it.each([
    [{ icon: "<script>" }, "Icône"],
    [{ icon: "abc" }, "Icône"],
    [{ cover: "http://insecure.example/a.jpg" }, "Couverture"],
    [{ cover: "javascript:alert(1)" }, "Couverture"],
    [{ cover: "rainbow" }, "Couverture"],
  ])("refuses %j", async (body, message) => {
    const ctx = await call(documents.updateDocument, body);
    expect(ctx.next).toHaveBeenCalledWith(expect.objectContaining({ status: 400, message: expect.stringContaining(message) }));
  });
});
