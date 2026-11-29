import { createHash } from "node:crypto";
import { prisma } from "../config/prismaClient";
import { embedTexts } from "../ai/openrouter";
import { decrypt } from "../utils/utils";
import { appQueue } from "../config/queue";
import { documentEvents } from "../utils/documentEvents";
import { searchableText } from "./searchService";

// Semantic search: pages are cut into passages, each embedded with the workspace's embedding
// model (Settings.aiEmbeddingModel); a question is embedded and compared (cosine) with all of
// them. Vectors are kept in memory (Postgres has no vector index here; workspaces are small).

const CHUNK_CHARS = 1200;
const BATCH = 32;

/** The embedding settings, or null when semantic search is off. */
export const embeddingConfig = async () => {
  const settings = await prisma.settings.findFirst({ select: { openrouterApiKey: true, aiEmbeddingModel: true } });
  if (!settings?.openrouterApiKey || !settings.aiEmbeddingModel) return null;
  const apiKey = decrypt(settings.openrouterApiKey);
  return apiKey ? { apiKey, model: settings.aiEmbeddingModel } : null;
};

/** Passages of a page: its title, then paragraphs grouped up to ~1200 characters. */
export const chunkPage = (title: string, type: string, text: string) => {
  const plain = searchableText(type, text);
  const paragraphs = plain.split(/\n\s*\n|\n(?=#)/).map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    for (let start = 0; start < paragraph.length; start += CHUNK_CHARS) {
      const piece = paragraph.slice(start, start + CHUNK_CHARS);
      // A short start (a heading) stays with what follows it.
      if (current.length > 200 && current.length + piece.length > CHUNK_CHARS) {
        chunks.push(current);
        current = "";
      }
      current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  // The title gives each passage its context.
  return (chunks.length ? chunks : [""]).map((chunk) => `${title || "Sans titre"}\n${chunk}`.trim());
};

const hashOf = (model: string, text: string) => createHash("sha1").update(`${model}\n${text}`).digest("hex");

// In-memory copy of every passage vector, reloaded after an indexation changes something.
let cache: { documentId: number; text: string; vector: Float32Array; norm: number }[] | null = null;
const invalidate = () => {
  cache = null;
};

/** (Re)indexes one page: only new or changed passages are embedded. */
export const indexPage = async (documentId: number) => {
  const config = await embeddingConfig();
  if (!config) return 0;
  const page = await prisma.document.findUnique({ where: { id: documentId }, select: { id: true, title: true, type: true, text: true, deleted_at: true } });
  if (!page || page.deleted_at) {
    const removed = await prisma.pageChunk.deleteMany({ where: { documentId } });
    if (removed.count) invalidate();
    return 0;
  }
  const wanted = chunkPage(page.title, page.type, page.text).map((text, position) => ({ text, position, hash: hashOf(config.model, text) }));
  const existing = await prisma.pageChunk.findMany({ where: { documentId }, select: { id: true, hash: true } });
  const known = new Set(existing.map((chunk) => chunk.hash));
  const fresh = wanted.filter((chunk) => !known.has(chunk.hash));
  const stale = existing.filter((chunk) => !wanted.some((item) => item.hash === chunk.hash));
  if (!fresh.length && !stale.length) return 0;
  const vectors: number[][] = [];
  for (let i = 0; i < fresh.length; i += BATCH) vectors.push(...(await embedTexts(config.apiKey, config.model, fresh.slice(i, i + BATCH).map((chunk) => chunk.text))));
  await prisma.$transaction([
    prisma.pageChunk.deleteMany({ where: { id: { in: stale.map((chunk) => chunk.id) } } }),
    prisma.pageChunk.createMany({ data: fresh.map((chunk, index) => ({ documentId, position: chunk.position, text: chunk.text, hash: chunk.hash, embedding: vectors[index] })) }),
  ]);
  invalidate();
  return fresh.length;
};

/** Indexes the pages changed since their passages were embedded (or never indexed). */
export const syncIndex = async () => {
  if (!(await embeddingConfig())) return 0;
  const pages = await prisma.document.findMany({ where: { deleted_at: null }, select: { id: true, last_update: true, chunks: { select: { created_at: true }, orderBy: { created_at: "desc" }, take: 1 } } });
  let embedded = 0;
  for (const page of pages) {
    const indexed = page.chunks[0]?.created_at;
    if (indexed && indexed >= page.last_update) continue;
    embedded += await indexPage(page.id).catch((error) => {
      console.error(`Could not index page ${page.id}:`, error instanceof Error ? error.message : error);
      return 0;
    });
  }
  // Passages of pages now in the trash.
  const trashed = await prisma.pageChunk.deleteMany({ where: { document: { deleted_at: { not: null } } } });
  if (trashed.count) invalidate();
  return embedded;
};

const norm = (vector: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < vector.length; i++) sum += vector[i] * vector[i];
  return Math.sqrt(sum) || 1;
};

const loadCache = async () => {
  if (!cache) {
    const rows = await prisma.pageChunk.findMany({ where: { document: { deleted_at: null } }, select: { documentId: true, text: true, embedding: true } });
    cache = rows.map((row) => {
      const vector = Float32Array.from(row.embedding);
      return { documentId: row.documentId, text: row.text, vector, norm: norm(vector) };
    });
  }
  return cache;
};

/** Pages whose content is closest in meaning to `query`, with their best passage. */
export const semanticSearch = async (query: string, limit = 8) => {
  const config = await embeddingConfig();
  if (!config) return null;
  const [question] = await embedTexts(config.apiKey, config.model, [query.slice(0, 2000)]);
  const questionNorm = norm(question);
  const best = new Map<number, { score: number; text: string }>();
  for (const chunk of await loadCache()) {
    if (chunk.vector.length !== question.length) continue;
    let dot = 0;
    for (let i = 0; i < question.length; i++) dot += question[i] * chunk.vector[i];
    const score = dot / (questionNorm * chunk.norm);
    const current = best.get(chunk.documentId);
    if (!current || score > current.score) best.set(chunk.documentId, { score, text: chunk.text });
  }
  const top = [...best].sort((a, b) => b[1].score - a[1].score).slice(0, limit);
  const pages = await prisma.document.findMany({ where: { id: { in: top.map(([id]) => id) }, deleted_at: null }, select: { id: true, title: true, type: true, icon: true } });
  return top
    .map(([id, hit]) => {
      const page = pages.find((item) => item.id === id);
      return page ? { ...page, score: Math.round(hit.score * 1000) / 1000, passage: hit.text.split("\n").slice(1).join(" ").slice(0, 600) } : null;
    })
    .filter((hit): hit is NonNullable<typeof hit> => hit !== null);
};

/** How much of the workspace is indexed. */
export const indexStatus = async () => {
  const config = await embeddingConfig();
  const [pages, indexed, chunks] = await Promise.all([
    prisma.document.count({ where: { deleted_at: null } }),
    prisma.document.count({ where: { deleted_at: null, chunks: { some: {} } } }),
    prisma.pageChunk.count(),
  ]);
  return { enabled: Boolean(config), model: config?.model ?? null, pages, indexed, chunks };
};

/**
 * Keeps the index up to date: a changed page is embedded again shortly after (one waiting job
 * per page), and a sync every 30 minutes catches the rest (new pages, a model change).
 */
export const startSemanticIndexing = () => {
  documentEvents.on("revised", ({ id }) => {
    void appQueue.add("embed-page", { documentId: id }, { jobId: `embed-${id}`, delay: 20_000, removeOnComplete: true, removeOnFail: true }).catch(() => undefined);
  });
  appQueue
    .upsertJobScheduler("embed-sync", { every: 30 * 60 * 1000 }, { name: "embed-sync", data: {} })
    .catch((error) => console.error("Could not schedule the semantic index sync:", error));
};
