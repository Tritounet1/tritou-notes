import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/queue", () => ({ scrapeQueue: {}, appQueue: {} }));
const preview = vi.hoisted(() => vi.fn());
const fetchPage = vi.hoisted(() => vi.fn());
vi.mock("../utils/linkPreview", async (original) => ({ ...(await original<typeof import("../utils/linkPreview")>()), getLinkPreview: preview, fetchPublicPage: fetchPage }));
const images = vi.hoisted(() => ({ prepareImage: vi.fn(), storeImage: vi.fn() }));
vi.mock("../utils/documentImageStorage", async (original) => ({ ...(await original<typeof import("../utils/documentImageStorage")>()), ...images }));
import { runTool, type ToolContext } from "../ai/tools";

const ctx = (overrides: Partial<ToolContext> = {}): ToolContext => ({ userId: 7, isAdmin: true, permissions: null, changed: new Set(), ...overrides });
const run = (name: string, args: unknown, context = ctx()) => runTool(name, JSON.stringify(args), context);
const page = { id: 3, title: "Notes", text: "Actuel", type: "TEXT", public: false, deleted_at: null, last_update: new Date(), lastEditorId: 7, authorId: 7 };

beforeEach(() => {
  resetDatabase();
  db.document.findFirst.mockResolvedValue(page);
  db.user.findFirst.mockResolvedValue({ id: 7 });
});

const blockOf = (text: string) => JSON.parse(decodeURIComponent(/::link\[(.*)\]::/.exec(text)![1]));

describe("upload_image", () => {
  const png = { url: "https://cdn.example/plan.png?sig=1", body: "", contentType: "image/png", data: Buffer.from("png"), truncated: false };
  beforeEach(() => {
    fetchPage.mockReset().mockResolvedValue(png);
    images.prepareImage.mockReset().mockResolvedValue({ data: Buffer.from("webp"), width: 800, height: 600, mimeType: "image/webp" });
    images.storeImage.mockReset().mockResolvedValue(undefined);
  });

  it("downloads, re-encodes and inserts an image in place of a marker", async () => {
    db.document.findFirst.mockResolvedValue({ ...page, text: "Avant\n🖼️ Image Notion\nAprès" });
    const result = await run("upload_image", { id: 3, url: "https://cdn.example/plan.png?sig=1", alt: "Plan", width: 60, replace_text: "🖼️ Image Notion" });
    expect(result).toMatchObject({ ok: true, output: { width: 800, height: 600 } });
    const imageId = (result.output as { imageId: string }).imageId;
    expect(images.storeImage).toHaveBeenCalledWith(3, imageId, Buffer.from("webp"));
    expect(db.documentImage.create.mock.calls[0][0].data).toMatchObject({ id: imageId, documentId: 3, filename: "plan.png", mimeType: "image/webp" });
    const text = db.document.update.mock.calls[0][0].data.text as string;
    expect(text).toMatch(/^Avant\n::image\[.*\]::\nAprès$/);
    expect(JSON.parse(decodeURIComponent(/::image\[(.*)\]::/.exec(text)![1]))).toEqual({ id: imageId, caption: "", alt: "Plan", width: 60 });
  });

  it("refuses big files, non-images, bad widths and unknown markers before storing anything", async () => {
    fetchPage.mockResolvedValue({ ...png, truncated: true });
    expect(await run("upload_image", { id: 3, url: "https://cdn.example/big.png" })).toMatchObject({ ok: false, summary: expect.stringContaining("10 Mo") });
    fetchPage.mockResolvedValue(png);
    images.prepareImage.mockRejectedValue(Object.assign(new Error("Formats acceptés : JPEG, PNG, WebP et GIF."), { status: 415 }));
    expect(await run("upload_image", { id: 3, url: "https://cdn.example/x.svg" })).toMatchObject({ ok: false, summary: expect.stringContaining("Formats acceptés") });
    expect(await run("upload_image", { id: 3, url: "https://cdn.example/x.png", width: 5 })).toMatchObject({ ok: false });
    expect(await run("upload_image", { id: 3, url: "https://cdn.example/x.png", replace_text: "absent" })).toMatchObject({ ok: false, summary: expect.stringContaining("introuvable") });
    fetchPage.mockRejectedValue(new Error("Adresse non publique."));
    expect(await run("upload_image", { id: 3, url: "http://10.0.0.1/x.png" })).toMatchObject({ ok: false, summary: expect.stringContaining("non publique") });
    expect(images.storeImage).not.toHaveBeenCalled();
  });
});

describe("link blocks", () => {
  it("embeds YouTube videos in place of a Markdown link", async () => {
    preview.mockResolvedValue({ title: "My 7 Year Guitar Progress", description: "bossabop guitar", image: "https://i.ytimg.com/vi/x/hq.jpg", siteName: "YouTube" });
    db.document.findFirst.mockResolvedValue({ ...page, text: "Vidéos :\n- [Vidéo 1](https://www.youtube.com/watch?v=DEUcoJI5-30)\nFin" });
    const result = await run("add_link_block", { id: 3, url: "https://www.youtube.com/watch?v=DEUcoJI5-30", replace_text: "- [Vidéo 1](https://www.youtube.com/watch?v=DEUcoJI5-30)" });
    expect(result).toMatchObject({ ok: true, output: { mode: "embed", title: "My 7 Year Guitar Progress" } });
    const text = db.document.update.mock.calls[0][0].data.text as string;
    expect(text.split("\n")).toHaveLength(3);
    expect(text).toMatch(/^Vidéos :\n::link\[.*\]::\nFin$/);
    expect(blockOf(text)).toMatchObject({ url: "https://www.youtube.com/watch?v=DEUcoJI5-30", mode: "embed", title: "My 7 Year Guitar Progress", siteName: "YouTube" });
  });

  it("adds a preview card at the end, and a bare link when there is no preview", async () => {
    preview.mockResolvedValue({ title: "FL Studio", description: "DAW", image: "", siteName: "Image-Line" });
    await run("add_link_block", { id: 3, url: "https://www.image-line.com/" });
    const text = db.document.update.mock.calls[0][0].data.text as string;
    expect(text.startsWith("Actuel\n\n::link[")).toBe(true);
    expect(blockOf(text)).toMatchObject({ mode: "preview", title: "FL Studio" });
    expect(blockOf(text)).not.toHaveProperty("image");
    preview.mockRejectedValue(new Error("down"));
    await run("add_link_block", { id: 3, url: "https://example.com/page" });
    expect(Object.keys(blockOf(db.document.update.mock.calls[1][0].data.text))).toEqual(["id", "url", "mode"]);
  });

  it("refuses bad URLs, modes, missing text and non-text pages", async () => {
    expect(await run("add_link_block", { id: 3, url: "javascript:alert(1)" })).toMatchObject({ ok: false });
    expect(await run("add_link_block", { id: 3, url: "https://a.fr", mode: "iframe" })).toMatchObject({ ok: false });
    expect(await run("add_link_block", { id: 3, url: "https://a.fr", mode: "url", replace_text: "absent" })).toMatchObject({ ok: false, summary: expect.stringContaining("introuvable") });
    db.document.findFirst.mockResolvedValue({ ...page, type: "TODO" });
    expect(await run("add_link_block", { id: 3, url: "https://a.fr" })).toMatchObject({ ok: false });
    expect(db.document.update).not.toHaveBeenCalled();
  });
});

describe("page extra tools", () => {
  it("lists the agenda, late tasks first", async () => {
    db.document.findMany.mockResolvedValue([
      { id: 5, title: "Courses", icon: null, text: JSON.stringify({ todos: [{ id: "a", title: "Pain", completed: false, due: "2099-01-01" }, { id: "b", title: "Vieux", completed: false, due: "2000-01-01" }, { id: "c", title: "Rien", completed: false }] }) },
    ]);
    const result = await run("list_agenda", {});
    const tasks = (result.output as { tasks: { title: string; overdue: boolean }[] }).tasks;
    expect(tasks.map((task) => [task.title, task.overdue])).toEqual([["Vieux", true], ["Pain", false]]);
  });

  it("sets a page's icon and cover, refusing invalid ones", async () => {
    const changes = ctx();
    expect(await run("set_page_appearance", { id: 3, icon: "🚀", cover: "ocean" }, changes)).toMatchObject({ ok: true });
    expect(db.document.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ icon: "🚀", cover: "ocean" }) }));
    expect(changes.changed.has(3)).toBe(true);
    expect(await run("set_page_appearance", { id: 3, cover: "http://insecure.example/x.png" })).toMatchObject({ ok: false, summary: expect.stringContaining("Couverture invalide") });
    expect(await run("set_page_appearance", { id: 3, icon: "🚀" }, ctx({ isAdmin: false, permissions: { modifyDocument: false } as never }))).toMatchObject({ ok: false });
  });

  it("turns the emoji at the start of a title into the page's icon", async () => {
    db.document.findFirst.mockResolvedValue({ ...page, title: "🎸 Guitare (musique)" });
    db.document.update.mockImplementation(async ({ data }: { data: object }) => ({ ...page, ...data }));
    expect(await run("set_page_appearance", { id: 3, from_title: true })).toMatchObject({ ok: true, output: { title: "Guitare (musique)", icon: "🎸" } });
    expect(db.document.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ title: "Guitare (musique)", icon: "🎸" }) }));
    db.document.findFirst.mockResolvedValue({ ...page, title: "Guitare" });
    expect(await run("set_page_appearance", { id: 3, from_title: true })).toMatchObject({ ok: false, summary: expect.stringContaining("ne commence pas par un emoji") });
  });

  it("lists versions and restores one of the page", async () => {
    db.documentHistory.findMany.mockResolvedValue([{ id: 11, created_at: new Date("2026-11-28T10:00:00Z"), title: "Notes", text: "Ancien texte", name: null, author: { username: "admin" } }]);
    expect((await run("list_versions", { id: 3 })).output).toEqual([{ id: 11, name: null, created_at: new Date("2026-11-28T10:00:00Z"), author: "admin", title: "Notes", preview: "Ancien texte", length: 12 }]);

    db.documentHistory.findFirst.mockResolvedValueOnce({ id: 11, documentId: 3, title: "Notes", text: "Ancien texte", created_at: new Date("2026-11-28T10:00:00Z") });
    expect(await run("restore_version", { id: 3, versionId: 11 })).toMatchObject({ ok: true });
    expect(db.document.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ text: "Ancien texte" }) }));
    expect(db.documentHistory.findFirst).toHaveBeenCalledWith({ where: { id: 11, documentId: 3 } });

    db.documentHistory.findFirst.mockResolvedValueOnce(null);
    expect(await run("restore_version", { id: 3, versionId: 99 })).toMatchObject({ ok: false });
  });

  it("lists the user's own notifications", async () => {
    db.notification.findMany.mockResolvedValue([{ id: 1, title: "Rappel", body: "", link: null, read_at: null, created_at: new Date() }]);
    const result = await run("list_notifications", { unreadOnly: true });
    expect(db.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 7, read_at: null } }));
    expect((result.output as { read: boolean }[])[0].read).toBe(false);
  });
});
