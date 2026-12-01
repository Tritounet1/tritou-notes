import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
import * as documents from "../controllers/documentController";
import * as templates from "../controllers/templateController";
import { dailyTitle, longDate, PAGE_TEMPLATES } from "../utils/pageTemplates";
import { runTool } from "../ai/tools";

beforeEach(() => {
  resetDatabase();
  db.user.findFirst.mockResolvedValue({ id: 7 });
});

describe("page templates", () => {
  it("dates pages in the workspace time zone", () => {
    expect(longDate(new Date("2026-11-30T23:30:00Z"), "Europe/Paris")).toBe("mardi 1 décembre 2026");
    expect(dailyTitle(new Date("2026-11-30T10:00:00Z"), "Europe/Paris")).toBe("30 novembre 2026");
    for (const template of PAGE_TEMPLATES) expect(template.content("lundi 30 novembre 2026").length).toBeGreaterThan(10);
  });

  it("creates a page from a template, with its type, content and icon", async () => {
    await call(documents.createDocument, { title: "Liste", template: "checklist" });
    const data = db.document.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ type: "TODO", icon: "✅" });
    expect(JSON.parse(data.text).todos).toHaveLength(2);
    const ctx = await call(documents.createDocument, { title: "X", template: "nope" });
    expect(ctx.next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });

  it("fills an empty page only, keeping its icon", async () => {
    db.document.findFirst.mockResolvedValue({ id: 3, type: "TEXT", text: "", icon: "🍋", title: "Réunion", public: false, last_update: new Date() });
    await call(templates.applyTemplate, { template: "meeting" }, { params: { id: "3" } });
    const data = db.document.update.mock.calls[0][0].data;
    expect(data.text).toContain("## Ordre du jour");
    expect(data.icon).toBeUndefined();

    db.document.findFirst.mockResolvedValue({ id: 3, type: "TEXT", text: "Déjà écrit", icon: null });
    const full = await call(templates.applyTemplate, { template: "meeting" }, { params: { id: "3" } });
    expect(full.next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    db.document.findFirst.mockResolvedValue({ id: 3, type: "TODO", text: "{}", icon: null });
    const wrongType = await call(templates.applyTemplate, { template: "meeting" }, { params: { id: "3" } });
    expect(wrongType.next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });

  it("opens today's page under Journal, creating both the first time", async () => {
    // No journal, no last sibling (positions), no page for today.
    db.document.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    db.document.create.mockResolvedValueOnce({ id: 20, title: "Journal", text: "Intro" }).mockResolvedValueOnce({ id: 21 });
    const created = await call(templates.openDailyPage);
    expect(created.res.status).toHaveBeenCalledWith(201);
    expect(created.json).toHaveBeenCalledWith({ id: 21, created: true });
    expect(db.document.create.mock.calls[1][0].data).toMatchObject({ title: dailyTitle(), parent: { connect: { id: 20 } } });

    db.document.findFirst.mockReset().mockResolvedValueOnce({ id: 20, title: "Journal", text: "" }).mockResolvedValueOnce({ id: 21 });
    const again = await call(templates.openDailyPage);
    expect(again.json).toHaveBeenCalledWith({ id: 21, created: false });
  });

  it("lets the assistant start a page from a template", async () => {
    db.document.create.mockResolvedValue({ id: 9, title: "Sprint", parentId: null });
    const result = await runTool("create_page", JSON.stringify({ title: "Sprint", template: "project" }), { userId: 7, isAdmin: true, permissions: null, changed: new Set() });
    expect(result.ok).toBe(true);
    expect(db.document.create.mock.calls[0][0].data).toMatchObject({ type: "TEXT", icon: "🚀", text: expect.stringContaining("## Jalons") });
  });
});
