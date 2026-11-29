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
