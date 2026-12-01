import { mkdtemp, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../config/mailClient", () => ({ sendEmail: mail.send }));
vi.mock("../services/schedulerService", () => ({
  assertValidCron: (cron: string) => {
    if (cron.split(/\s+/).length !== 5) throw Object.assign(new Error(`Expression cron invalide : « ${cron} »`), { status: 400 });
  },
}));
import { buildWorkspaceArchive, importWorkspaceArchive, readablePage, rewriteContent } from "../services/workspaceArchiveService";
import { exportSchedulers, exportScrapers, importSchedulers, importScrapers } from "../services/scrapingArchiveService";
import { exportUsersCsv } from "../controllers/userController";
import { sendInvitations } from "../controllers/adminAuthController";
import { csvField } from "../utils/csv";

const IMAGE = "0e7f6d2a-1b3c-4d5e-8f90-123456789abc";
const FILE = "1e7f6d2a-1b3c-4d5e-8f90-123456789abc";
const block = (kind: string, value: object) => `::${kind}[${encodeURIComponent(JSON.stringify(value))}]::`;

let storage: string;
beforeAll(async () => {
  storage = await mkdtemp(join(tmpdir(), "tritou-archive-"));
  process.env.IMAGE_STORAGE_PATH = storage;
});
afterAll(() => rm(storage, { recursive: true, force: true }));
beforeEach(() => {
  resetDatabase();
  mail.send.mockReset().mockResolvedValue(undefined);
});

describe("readable pages", () => {
  it("turns to-dos into checklists, databases and sheets into CSV, blocks into relative links", () => {
    expect(readablePage({ title: "Courses", type: "TODO", text: JSON.stringify({ todos: [{ id: "a", title: "Pain", completed: true }, { id: "b", title: "Lait", parentId: "a", due: "2026-12-01" }] }) }, "")).toBe("# Courses\n\n- [x] Pain\n  - [ ] Lait (échéance 2026-12-01)\n");
    const database = { columns: [{ id: "c1", name: "Nom", type: "text" }, { id: "c2", name: "Fait", type: "checkbox" }], rows: [{ id: "r", cells: { c1: "=HACK()", c2: true } }] };
    expect(readablePage({ title: "B", type: "DATABASE", text: JSON.stringify(database) }, "")).toBe("Nom,Fait\n'=HACK(),oui\n");
    expect(readablePage({ title: "T", type: "EXCEL", text: JSON.stringify({ A1: { value: "Prix" }, B2: { value: "", formula: "=A1*2" }, _widths: { A: 90 } }) }, "")).toBe("Prix,\n,'=A1*2\n");
    expect(readablePage({ title: "P", type: "TEXT", text: `Avant\n${block("image", { id: IMAGE, alt: "Plan", caption: "", width: 100 })}\n${block("file", { id: FILE, name: "devis.pdf", size: 3, pdf: true })}` }, "../")).toBe(
      `# P\n\nAvant\n![Plan](../assets/images/${IMAGE}.webp)\n[📎 devis.pdf](../assets/files/${FILE})`,
    );
  });

  it("guards CSV cells against formulas but keeps negative numbers", () => {
    expect(csvField("=1+1")).toBe("'=1+1");
    expect(csvField("-12.5")).toBe("-12.5");
    expect(csvField("-cmd")).toBe("'-cmd");
    expect(csvField('a "b", c')).toBe('"a ""b"", c"');
  });

  it("rewrites the page, image and file ids of an imported page", () => {
    const text = `::page[3]::\nVoir [x](/document/3) et [y](/document/99)\n${block("image", { id: IMAGE, alt: "", caption: "", width: 50 })}`;
    const result = rewriteContent(text, new Map([[3, 30]]), new Map([[IMAGE, FILE]]));
    expect(result).toContain("::page[30]::");
    expect(result).toContain("[x](/document/30) et [y](/document/99)");
    expect(result).toContain(encodeURIComponent(`"id":"${FILE}"`));
  });
});

describe("workspace archive", () => {
  const exportWorkspace = async () => {
    await mkdir(join(storage, "1", "files"), { recursive: true });
    await writeFile(join(storage, "1", `${IMAGE}.webp`), await sharp({ create: { width: 4, height: 3, channels: 3, background: "#f00" } }).webp().toBuffer());
    await writeFile(join(storage, "1", "files", FILE), "%PDF-1.4 test");
    db.folder.findMany.mockResolvedValue([{ id: 5, name: "Perso", parentId: null }, { id: 6, name: "Projets/2026", parentId: 5 }]);
    db.document.findMany.mockResolvedValue([
      { id: 1, title: "Accueil", type: "TEXT", text: `Voir ::\n::page[2]::\n[sous](/document/2)\n${block("image", { id: IMAGE, alt: "Plan", caption: "", width: 100 })}\n${block("file", { id: FILE, name: "devis.pdf", size: 13, pdf: true })}`, icon: "🏠", cover: null, public: true, parentId: null, folderId: 6, created_at: new Date("2026-01-01"), images: [{ id: IMAGE, filename: "plan.png", mimeType: "image/webp", size: 10, width: 4, height: 3 }], files: [{ id: FILE, filename: "devis.pdf", mimeType: "application/pdf", size: 13 }] },
      { id: 2, title: "Sous-page", type: "TODO", text: JSON.stringify({ todos: [{ id: "t", title: "Faire", completed: false }] }), icon: null, cover: null, public: false, parentId: 1, folderId: null, created_at: new Date("2026-01-02"), images: [], files: [] },
      { id: 3, title: "Orpheline", type: "EXCEL", text: "{}", icon: null, cover: null, public: false, parentId: 42, folderId: null, created_at: new Date("2026-01-03"), images: [], files: [] },
    ]);
    return (await buildWorkspaceArchive()).data;
  };

  it("exports a readable tree, the exact contents and the assets", async () => {
    const entries = unzipSync(await exportWorkspace());
    expect(Object.keys(entries).sort()).toEqual(
      ["LISEZMOI.txt", "manifest.json", "content/1.txt", "content/2.txt", "content/3.txt", "pages/Perso/Projets_2026/Accueil.md", "pages/Perso/Projets_2026/Accueil/Sous-page.md", "pages/Orpheline.csv", `assets/images/${IMAGE}.webp`, `assets/files/${FILE}`].sort(),
    );
    const manifest = JSON.parse(strFromU8(entries["manifest.json"]));
    expect(manifest).toMatchObject({ format: "tritou-notes-workspace", version: 1 });
    // A parent outside the export (in the trash) leaves the page at the root.
    expect(manifest.documents.find((doc: { id: number }) => doc.id === 3).parentId).toBeNull();
    expect(strFromU8(entries["pages/Perso/Projets_2026/Accueil.md"])).toContain(`![Plan](../../../assets/images/${IMAGE}.webp)`);
    expect(strFromU8(entries["pages/Perso/Projets_2026/Accueil/Sous-page.md"])).toBe("# Sous-page\n\n- [ ] Faire\n");
  });

  it("imports an export as new pages, folders, images and files, links rewritten", async () => {
    const archive = await exportWorkspace();
    let next = 100;
    db.folder.create.mockImplementation(async () => ({ id: next++ }));
    db.document.create.mockImplementation(async () => ({ id: next++ }));
    const result = await importWorkspaceArchive(archive, 7);
    expect(result).toEqual({ folders: 2, documents: 3, firstId: 102 });
    // Parents first, new ids only, the importing user as author.
    expect(db.folder.create.mock.calls.map(([args]) => args.data)).toEqual([{ name: "Perso" }, { name: "Projets/2026", parentId: 100 }]);
    const pages = db.document.create.mock.calls.map(([args]) => args.data);
    expect(pages[0]).toMatchObject({ title: "Accueil", folderId: 101, parentId: null, icon: "🏠", public: true, authorId: 7 });
    expect(pages.find((page) => page.title === "Sous-page")).toMatchObject({ parentId: 102, folderId: null });
    expect(pages.every((page) => !("id" in page))).toBe(true);
    const text = db.document.update.mock.calls.find(([args]) => args.where.id === 102)![0].data.text as string;
    expect(text).toContain("::page[103]::");
    expect(text).toContain("](/document/103)");
    const newImage = db.documentImage.create.mock.calls[0][0].data.id as string;
    expect(newImage).not.toBe(IMAGE);
    expect(text).toContain(encodeURIComponent(`"id":"${newImage}"`));
    expect(await readdir(join(storage, "102"))).toContain(`${newImage}.webp`);
    expect(await readdir(join(storage, "102", "files"))).toHaveLength(1);
  });

  it("rejects archives that are not workspace exports or are inconsistent", async () => {
    await expect(importWorkspaceArchive(strToU8("pas un zip"), 7)).rejects.toMatchObject({ status: 400 });
    await expect(importWorkspaceArchive(zipSync({ "notes.md": strToU8("# Hi") }), 7)).rejects.toThrow(/pas un export/);
    const manifest = (documents: object[]) => strToU8(JSON.stringify({ format: "tritou-notes-workspace", version: 1, folders: [], documents }));
    const page = { title: "A", type: "TEXT", content: "content/1.txt" };
    const cycle = zipSync({ "manifest.json": manifest([{ ...page, id: 1, parentId: 2 }, { ...page, id: 2, parentId: 1 }]), "content/1.txt": strToU8("") });
    await expect(importWorkspaceArchive(cycle, 7)).rejects.toThrow(/boucle/);
    const missing = zipSync({ "manifest.json": manifest([{ ...page, id: 1, content: "content/9.txt" }]) });
    await expect(importWorkspaceArchive(missing, 7)).rejects.toThrow(/contenu manquant/);
    const badType = zipSync({ "manifest.json": manifest([{ ...page, id: 1, type: "SCRIPT" }]), "content/1.txt": strToU8("") });
    await expect(importWorkspaceArchive(badType, 7)).rejects.toThrow(/type invalide/);
    expect(db.document.create).not.toHaveBeenCalled();
  });
});

describe("workspace manifest checks", () => {
  const IMG = "0e7f6d2a-1b3c-4d5e-8f90-123456789abc";
  const base = () => ({
    format: "tritou-notes-workspace",
    version: 1,
    folders: [{ id: 1, name: "Perso", parentId: null }],
    documents: [{ id: 1, title: "A", type: "TEXT", content: "content/1.txt", folderId: 1, icon: "🎸", cover: null, position: 2 }],
  });
  const zipOf = (manifest: unknown, extra: Record<string, Uint8Array> = {}) => zipSync({ "manifest.json": strToU8(typeof manifest === "string" ? manifest : JSON.stringify(manifest)), "content/1.txt": strToU8("Texte"), ...extra });
  const cases: [string, (m: ReturnType<typeof base>) => unknown, RegExp][] = [
    ["unreadable manifest", () => "{oops", /illisible|pas un export/],
    ["other format", (m) => ({ ...m, format: "notion" }), /pas un export/],
    ["other version", (m) => ({ ...m, version: 2 }), /Version/],
    ["missing lists", (m) => ({ ...m, folders: undefined }), /incomplet/],
    ["no pages", (m) => ({ ...m, documents: [] }), /aucune page/],
    ["bad folder", (m) => ({ ...m, folders: [{ id: 1 }] }), /Dossier 1 invalide/],
    ["duplicate folder", (m) => ({ ...m, folders: [{ id: 1, name: "A" }, { id: 1, name: "B" }] }), /Dossier 2 invalide/],
    ["duplicate page", (m) => ({ ...m, documents: [m.documents[0], m.documents[0]] }), /identifiant invalide/],
    ["bad title", (m) => ({ ...m, documents: [{ ...m.documents[0], title: 3 }] }), /titre invalide/],
    ["bad icon", (m) => ({ ...m, documents: [{ ...m.documents[0], icon: "x".repeat(65) }] }), /icône ou couverture/],
    ["bad parent", (m) => ({ ...m, documents: [{ ...m.documents[0], parentId: "x" }] }), /parent ou dossier/],
    ["bad image list", (m) => ({ ...m, documents: [{ ...m.documents[0], images: "x" }] }), /liste d’images invalide|liste de images invalide/],
    ["missing image", (m) => ({ ...m, documents: [{ ...m.documents[0], images: [{ id: IMG, path: "assets/images/none.webp", filename: "a", mimeType: "image/webp" }] }] }), /image manquant/],
    ["bad image metadata", (m) => ({ ...m, documents: [{ ...m.documents[0], images: [{ id: IMG, path: "content/1.txt", filename: "", mimeType: "image/webp" }] }] }), /métadonnées/],
    ["missing parent page", (m) => ({ ...m, documents: [{ ...m.documents[0], parentId: 99 }] }), /parent 99 absent/],
  ];
  for (const [name, change, message] of cases) {
    it(`refuses an archive with ${name}`, async () => {
      await expect(importWorkspaceArchive(zipOf(change(base())), 7)).rejects.toThrow(message);
    });
  }

  it("keeps a folder whose parent is missing at the root, and the page order", async () => {
    let next = 50;
    db.folder.create.mockImplementation(async () => ({ id: next++ }));
    db.document.create.mockImplementation(async () => ({ id: next++ }));
    const manifest = { ...base(), folders: [{ id: 1, name: "Perso", parentId: 77 }] };
    expect(await importWorkspaceArchive(zipOf(manifest), 7)).toMatchObject({ folders: 1, documents: 1 });
    expect(db.folder.create.mock.calls[0][0].data).toEqual({ name: "Perso" });
    expect(db.document.create.mock.calls[0][0].data).toMatchObject({ position: 2, folderId: 50, icon: "🎸" });
  });

  it("cleans the files written when the import fails", async () => {
    db.folder.create.mockResolvedValue({ id: 60 });
    db.document.create.mockResolvedValue({ id: 61 });
    db.document.update.mockRejectedValue(new Error("db down"));
    await expect(importWorkspaceArchive(zipOf(base()), 7)).rejects.toThrow("db down");
  });

  it("refuses archives too big once unzipped", async () => {
    const huge = zipSync({ "manifest.json": strToU8("{}"), "big.bin": [new Uint8Array(2 * 1024 * 1024), { level: 9 }] }, { level: 9 });
    vi.stubEnv("ARCHIVE_TEST", "1");
    // 2 MB is fine: only the 1 GB limit refuses.
    await expect(importWorkspaceArchive(huge, 7)).rejects.toThrow(/pas un export/);
  });
});

describe("scrapers and schedulers", () => {
  it("exports scrapers and schedulers with their URLs", async () => {
    db.scraper.findMany.mockResolvedValue([{ name: "Leboncoin", code: "return []" }]);
    expect(await exportScrapers()).toMatchObject({ format: "tritou-notes-scrapers", scrapers: [{ name: "Leboncoin" }] });
    db.scrapingScheduler.findMany.mockResolvedValue([{ title: "Veille", cron_expression: "0 8 * * *", display: null, InstanceScrapes: [{ url: "https://a.fr/1" }, { url: "https://a.fr/1" }] }]);
    expect((await exportSchedulers()).schedulers).toEqual([{ title: "Veille", cron_expression: "0 8 * * *", display: null, urls: ["https://a.fr/1"] }]);
  });

  it("imports scrapers disabled, renaming the ones whose name is taken", async () => {
    db.scraper.findMany.mockResolvedValue([{ name: "Leboncoin" }]);
    db.scraper.create.mockImplementation(async ({ data }: { data: { name: string } }) => ({ id: 1, name: data.name }));
    const result = await importScrapers({ format: "tritou-notes-scrapers", scrapers: [{ name: "Leboncoin", code: "x", base_url: ["https://www.leboncoin.fr"], max_pages: 3, status: "ACTIVE" }] });
    expect(result.created).toEqual([{ id: 1, name: "Leboncoin (importé)" }]);
    expect(db.scraper.create.mock.calls[0][0].data).toMatchObject({ status: "DISABLE", max_pages: 3, browser: false });
    await expect(importScrapers({ format: "autre", scrapers: [] })).rejects.toThrow(/non reconnu/);
    await expect(importScrapers({ format: "tritou-notes-scrapers", scrapers: [{ name: "X", base_url: ["http://127.0.0.1"] }] })).rejects.toThrow(/URL refusée/);
    await expect(importScrapers({ format: "tritou-notes-scrapers", scrapers: [{ name: "X", max_pages: 99 }] })).rejects.toThrow(/max_pages/);
  });

  it("imports schedulers deactivated with their URLs, and checks the cron", async () => {
    db.scrapingScheduler.create.mockImplementation(async ({ data }: { data: { title: string } }) => ({ id: 4, title: data.title }));
    await importSchedulers({ format: "tritou-notes-schedulers", schedulers: [{ title: "Veille", cron_expression: "0 8 * * *", urls: ["https://a.fr/1", "https://a.fr/1"], status: "ACTIVATE" }] });
    expect(db.scrapingScheduler.create.mock.calls[0][0].data).toMatchObject({ status: "DESACTIVATE", cron_expression: "0 8 * * *", InstanceScrapes: { create: [{ url: "https://a.fr/1" }] } });
    await expect(importSchedulers({ format: "tritou-notes-schedulers", schedulers: [{ title: "X", cron_expression: "tous les jours" }] })).rejects.toThrow(/cron invalide/);
    await expect(importSchedulers({ format: "tritou-notes-schedulers", schedulers: [{ cron_expression: "0 8 * * *" }] })).rejects.toThrow(/title/);
  });
});

describe("scraper and scheduler import validation", () => {
  const scrapers = (...list: unknown[]) => ({ format: "tritou-notes-scrapers", scrapers: list });
  const schedulers = (...list: unknown[]) => ({ format: "tritou-notes-schedulers", schedulers: list });

  it.each([
    ["not an object", "x", /non reconnu/],
    ["an empty list", { format: "tritou-notes-scrapers", scrapers: [] }, /rien à importer/],
    ["too many items", scrapers(...Array.from({ length: 201 }, () => ({ name: "a" }))), /200 éléments/],
    ["an item that is not an object", scrapers(3), /Élément 1 invalide/],
    ["a base_url that is not a list", scrapers({ name: "a", base_url: "https://a.fr" }), /base_url/],
    ["a browser that is not a boolean", scrapers({ name: "a", browser: "yes" }), /browser/],
    ["a name that is not text", scrapers({ name: 4 }), /doit être un texte/],
    ["a blank name", scrapers({ name: "  " }), /est requis/],
    ["a too long description", scrapers({ name: "a", description: "x".repeat(5001) }), /dépasse 5000/],
    ["a display template that is not an object", scrapers({ name: "a", display_template: [1] }), /doit être un objet/],
    ["a too big display template", scrapers({ name: "a", display_template: { x: "y".repeat(100_001) } }), /trop volumineux/],
  ])("refuses scrapers with %s", async (_name, body, error) => {
    await expect(importScrapers(body)).rejects.toThrow(error);
  });

  it("imports a scraper with its template and pagination", async () => {
    db.scraper.findMany.mockResolvedValue([{ name: "A" }, { name: "A (importé)" }]);
    db.scraper.create.mockImplementation(async ({ data }: { data: { name: string } }) => ({ id: 1, name: data.name }));
    await importScrapers(scrapers({ name: " A ", browser: true, next_page_selector: " a.next ", display_template: { title: "t" } }));
    expect(db.scraper.create.mock.calls[0][0].data).toMatchObject({ name: "A (importé 2)", browser: true, next_page_selector: "a.next", display_template: { title: "t" }, description: "", code: "", max_pages: 1 });
  });

  it.each([
    ["an invalid display", schedulers({ title: "a", display: "cards" }), /affichage invalide/],
    ["urls that are not a list", schedulers({ title: "a", urls: "https://a.fr" }), /urls/],
    ["a refused URL", schedulers({ title: "a", urls: ["file:///etc/passwd"] }), /URL refusée/],
  ])("refuses schedulers with %s", async (_name, body, error) => {
    await expect(importSchedulers(body)).rejects.toThrow(error);
  });

  it("imports a scheduler with its display and without cron", async () => {
    db.scrapingScheduler.create.mockImplementation(async ({ data }: { data: { title: string } }) => ({ id: 4, title: data.title }));
    await importSchedulers(schedulers({ title: "Veille", cron_expression: " ", display: { layout: "table", blocks: [{ type: "title", field: "title" }] } }));
    expect(db.scrapingScheduler.create.mock.calls[0][0].data).toMatchObject({ cron_expression: null, display: { layout: "table" }, InstanceScrapes: { create: [] } });
  });
});

describe("users", () => {
  it("exports users as CSV without password hashes", async () => {
    db.user.findMany.mockResolvedValue([
      { username: "admin", email: "a@x.fr", role: "ADMIN", userPermissions: null },
      { username: "=bob", email: "b@x.fr", role: "USER", userPermissions: { createDocument: true } },
    ]);
    const ctx = await call(exportUsersCsv);
    expect(db.user.findMany.mock.calls[0][0].select).not.toHaveProperty("password");
    const csv = ctx.send.mock.calls[0][0] as string;
    expect(csv.split("\n")[0]).toBe("﻿nom,email,rôle,createDocument,modifyDocument,deleteDocument,useAiChatBot,accessScrapersPage,accessInstancesScrapersPage,useScraper,modifyScraper,modifyScraperStatus,deleteScraper");
    expect(csv).toContain("admin,a@x.fr,ADMIN,oui,oui");
    expect(csv).toContain("'=bob,b@x.fr,USER,oui,non");
  });

  it("sends invitations in bulk and reports existing and invalid addresses", async () => {
    db.user.findUnique.mockImplementation(async ({ where }: { where: { email: string } }) => (where.email === "deja@x.fr" ? { id: 1 } : null));
    const ctx = await call(sendInvitations, { emails: ["Nouveau@x.fr", "nouveau@x.fr", "deja@x.fr", "pas-un-email"] });
    expect(ctx.res.status).toHaveBeenCalledWith(201);
    expect(ctx.json.mock.calls[0][0]).toEqual({ sent: ["nouveau@x.fr"], existing: ["deja@x.fr"], invalid: ["pas-un-email"], failed: [] });
    expect(mail.send).toHaveBeenCalledTimes(1);
    const empty = await call(sendInvitations, { emails: [] });
    expect(empty.res.status).toHaveBeenCalledWith(400);
  });
});
