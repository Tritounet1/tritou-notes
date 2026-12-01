import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/queue", () => ({ appQueue: { add: vi.fn(), upsertJobScheduler: vi.fn() }, scrapeQueue: {} }));
vi.mock("../utils/utils", () => ({ decrypt: () => "key", encrypt: (value: string) => value }));
import { chunkPage, indexPage, semanticSearch } from "../services/semanticService";

// Fake embeddings: 3 dimensions, "budget" / "voyage" / other words.
const vectorOf = (text: string) => [/budget|argent|dépense/i.test(text) ? 1 : 0, /voyage|japon|vol/i.test(text) ? 1 : 0, 0.1];
const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
  const { input } = JSON.parse(init.body as string);
  return new Response(JSON.stringify({ data: input.map((text: string, index: number) => ({ index, embedding: vectorOf(text) })) }), { status: 200 });
});

beforeEach(() => {
  resetDatabase();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  db.settings.findFirst.mockResolvedValue({ openrouterApiKey: "enc", aiEmbeddingModel: "openai/text-embedding-3-small" });
});
afterEach(() => vi.unstubAllGlobals());

describe("semantic search", () => {
  it("cuts a page into titled passages", () => {
    const chunks = chunkPage("Voyage", "TEXT", `# Japon\n\n${"Tokyo ".repeat(300)}\n\nKyoto`);
    expect(chunks.length).toBe(2);
    expect(chunks.every((chunk) => chunk.startsWith("Voyage\n"))).toBe(true);
  });

  it("embeds only new passages and drops the stale ones", async () => {
    db.document.findUnique.mockResolvedValue({ id: 3, title: "Budget", type: "TEXT", text: "Dépenses du mois", deleted_at: null });
    db.pageChunk.findMany.mockResolvedValue([{ id: 1, hash: "old" }]);
    expect(await indexPage(3)).toBe(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({ model: "openai/text-embedding-3-small", input: ["Budget\nDépenses du mois"] });
    expect(db.pageChunk.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [1] } } });
    expect(db.pageChunk.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ documentId: 3, embedding: [1, 0, 0.1] })] });
  });

  it("finds the pages closest in meaning, with their best passage", async () => {
    db.pageChunk.findMany.mockResolvedValue([
      { documentId: 3, text: "Budget\nDépenses du mois", embedding: [1, 0, 0.1] },
      { documentId: 4, text: "Voyage\nVol pour Tokyo", embedding: [0, 1, 0.1] },
    ]);
    db.document.findMany.mockResolvedValue([{ id: 4, title: "Voyage", type: "TEXT", icon: null }, { id: 3, title: "Budget", type: "TEXT", icon: null }]);
    const hits = await semanticSearch("Quand part-on au Japon ?", 2);
    expect(hits?.map((hit) => hit.id)).toEqual([4, 3]);
    expect(hits?.[0].passage).toBe("Vol pour Tokyo");
  });

  it("is off without an embedding model", async () => {
    db.settings.findFirst.mockResolvedValue({ openrouterApiKey: "enc", aiEmbeddingModel: null });
    expect(await semanticSearch("x")).toBeNull();
    expect(await indexPage(3)).toBe(0);
  });
});

describe("semantic index upkeep", () => {
  it("drops the passages of a page gone or trashed, and does nothing when unchanged", async () => {
    const { indexPage } = await import("../services/semanticService");
    db.document.findUnique.mockResolvedValue(null);
    db.pageChunk.deleteMany.mockResolvedValue({ count: 2 });
    expect(await indexPage(3)).toBe(0);
    expect(db.pageChunk.deleteMany).toHaveBeenCalledWith({ where: { documentId: 3 } });
    db.document.findUnique.mockResolvedValue({ id: 3, title: "Budget", type: "TEXT", text: "Dépenses", deleted_at: null });
    db.pageChunk.findMany.mockResolvedValue([]);
    expect(await indexPage(3)).toBe(1);
    // Indexed again with the same content: nothing is embedded.
    const { hash } = db.pageChunk.createMany.mock.calls[0][0].data[0];
    db.pageChunk.findMany.mockResolvedValue([{ id: 5, hash }]);
    fetchMock.mockClear();
    expect(await indexPage(3)).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("syncs the pages changed since they were indexed, and clears trashed passages", async () => {
    const { syncIndex } = await import("../services/semanticService");
    const old = new Date("2026-01-01");
    db.document.findMany.mockResolvedValue([
      { id: 1, last_update: new Date("2026-02-01"), chunks: [{ created_at: old }] },
      { id: 2, last_update: old, chunks: [{ created_at: new Date("2026-03-01") }] },
      { id: 3, last_update: old, chunks: [] },
    ]);
    db.document.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => (where.id === 3 ? Promise.reject(new Error("boom")) : { id: where.id, title: "Budget", type: "TEXT", text: "Dépenses", deleted_at: null }));
    db.pageChunk.findMany.mockResolvedValue([]);
    db.pageChunk.deleteMany.mockResolvedValue({ count: 1 });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await syncIndex()).toBe(1);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("page 3"), "boom");
    errors.mockRestore();
    expect(db.pageChunk.deleteMany).toHaveBeenLastCalledWith({ where: { document: { deleted_at: { not: null } } } });
  });

  it("is off without an embedding model", async () => {
    const { syncIndex, indexPage: index, semanticSearch: searchPages, indexStatus } = await import("../services/semanticService");
    db.settings.findFirst.mockResolvedValue({ openrouterApiKey: "enc", aiEmbeddingModel: null });
    expect(await syncIndex()).toBe(0);
    expect(await index(1)).toBe(0);
    expect(await searchPages("budget")).toBeNull();
    db.document.count.mockResolvedValue(4);
    db.pageChunk.count.mockResolvedValue(0);
    expect(await indexStatus()).toEqual({ enabled: false, model: null, pages: 4, indexed: 4, chunks: 0 });
  });

  it("re-embeds a page after an edit and schedules the periodic sync", async () => {
    const { startSemanticIndexing } = await import("../services/semanticService");
    const { appQueue } = await import("../config/queue");
    const { documentEvents } = await import("../utils/documentEvents");
    (appQueue.upsertJobScheduler as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    (appQueue.add as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
    startSemanticIndexing();
    documentEvents.emit("revised", { id: 8, text: "x", last_update: new Date() });
    expect(appQueue.add).toHaveBeenCalledWith("embed-page", { documentId: 8 }, expect.objectContaining({ jobId: "embed-8" }));
    expect(appQueue.upsertJobScheduler).toHaveBeenCalledWith("embed-sync", expect.anything(), expect.anything());
  });

  it("keeps going when the queue is unavailable", async () => {
    const { startSemanticIndexing } = await import("../services/semanticService");
    const { appQueue } = await import("../config/queue");
    const { documentEvents } = await import("../utils/documentEvents");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    (appQueue.upsertJobScheduler as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("redis"));
    (appQueue.add as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("redis"));
    documentEvents.removeAllListeners("revised");
    startSemanticIndexing();
    documentEvents.emit("revised", { id: 9, text: "x", last_update: new Date() });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(error).toHaveBeenCalledWith("Could not schedule the semantic index sync:", expect.any(Error));
    documentEvents.removeAllListeners("revised");
    error.mockRestore();
  });
});

