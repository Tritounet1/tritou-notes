import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { mentionedPageParts, conversationTitle, runTurn, toDisplayMessages } from "../ai/agent";
import { recordTurn, turnsOf, undoTurn } from "../services/aiUndoService";
import { isTransform, transformText } from "../ai/transform";
import { extractFromAttachment } from "../ai/extract";
import { assertBudget, budgetOf, recordUsage } from "../services/aiBudgetService";
import { listEmbeddingModels, type Usage } from "../ai/openrouter";
import { embeddingConfig, indexStatus } from "../services/semanticService";
import { appQueue } from "../config/queue";
import { attachmentToPart, MAX_ATTACHMENTS, type Attachment } from "../ai/attachments";
import type { ToolContext } from "../ai/toolKit";
import { generateImage as generateWithOpenRouter, getAiConfig, listImageModels, listTextModels } from "../ai/openrouter";
import { prisma } from "../config/prismaClient";
import { prepareImage, removeImage, storeImage } from "../utils/documentImageStorage";
import { aiMessageBudget } from "../utils/failureLimiter";
import { httpError, toHttpError } from "../utils/httpError";


// ---- Helpers ----

/** The current user's conversation, or a 404 (conversations are private). */
const ownConversation = async (req: Request<{ id: string }>) => {
  const conversation = await prisma.conversation.findFirst({
    where: { id: Number(req.params.id), authorId: req.user.id },
    include: { document: { select: { id: true, title: true, type: true } } },
  });
  if (!conversation) throw httpError("Conversation introuvable", 404);
  return conversation;
};

const toolContext = async (req: Request): Promise<ToolContext> => ({
  userId: req.user.id,
  isAdmin: req.user.role === "ADMIN",
  permissions: await prisma.userPermissions.findUnique({ where: { userId: req.user.id } }),
  changed: new Set<number>(),
});

// ---- Models & config ----

export const getModels = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { apiKey } = await getAiConfig();
    const [text, image] = await Promise.all([listTextModels(apiKey), listImageModels(apiKey)]);
    res.json({ text, image });
  } catch (error) {
    next(error);
  }
};

// Text models for the chat's model picker (any chat user), cached: the list rarely changes.
let modelCache: { at: number; models: { id: string; name: string; pricing: { prompt: number; completion: number } | null }[] } | null = null;
const MODEL_CACHE_MS = 10 * 60 * 1000;

export const getTextModels = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    if (!modelCache || Date.now() - modelCache.at > MODEL_CACHE_MS) {
      const { apiKey } = await getAiConfig();
      const models = (await listTextModels(apiKey)).map(({ id, name, pricing }) => ({ id, name, pricing }));
      modelCache = { at: Date.now(), models };
    }
    res.json(modelCache.models);
  } catch (error) {
    next(error);
  }
};

/** What the chat UI needs: which models are configured (never the key). */
export const getAiStatus = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const settings = await prisma.settings.findFirst({ select: { openrouterApiKey: true, aiTextModel: true, aiImageModel: true } });
    res.json({
      configured: Boolean(settings?.openrouterApiKey),
      textModel: settings?.aiTextModel ?? null,
      imageModel: settings?.aiImageModel ?? null,
    });
  } catch (error) {
    next(error);
  }
};

// ---- Conversations ----

/** `?documentId=12` for a page's conversations, `?documentId=none` for global ones. */
export const listConversations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const raw = req.query.documentId;
    const documentId = raw === "none" ? null : raw === undefined ? undefined : Number(raw);
    if (documentId !== undefined && documentId !== null && !Number.isInteger(documentId)) throw httpError("documentId invalide");
    const conversations = await prisma.conversation.findMany({
      where: { authorId: req.user.id, ...(documentId !== undefined && { documentId }) },
      select: { id: true, title: true, documentId: true, created_at: true, updated_at: true },
      orderBy: { updated_at: "desc" },
    });
    res.json(conversations);
  } catch (error) {
    next(error);
  }
};

/**
 * Conversations of the user whose messages contain `q`, with an excerpt around the first match
 * (titles are filtered by the app itself).
 */
export const searchConversations = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    if (q.length < 2) {
      res.json([]);
      return;
    }
    const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await prisma.$queryRaw<{ conversationId: number; data: unknown }[]>`
      SELECT m."conversationId", m.data FROM "AiMessage" m
      JOIN "Conversation" c ON c.id = m."conversationId"
      WHERE c."authorId" = ${req.user.id} AND m.role IN ('user', 'assistant') AND m.data::text ILIKE ${pattern}
      ORDER BY m.id DESC LIMIT 200`;
    const needle = q.toLowerCase();
    const found = new Map<number, string>();
    for (const row of rows) {
      if (found.has(row.conversationId)) continue;
      const content = (row.data as { content?: unknown })?.content;
      const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part?.type === "text" && !String(part.text).startsWith("<") ? part.text : "")).join(" ") : "";
      const at = text.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      const start = Math.max(0, at - 50);
      found.set(row.conversationId, `${start > 0 ? "…" : ""}${text.slice(start, at + q.length + 70).replace(/\s+/g, " ").trim()}…`);
    }
    res.json([...found].map(([id, excerpt]) => ({ id, excerpt })));
  } catch (error) {
    next(error);
  }
};

export const createConversation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const documentId = req.body?.documentId == null ? null : Number(req.body.documentId);
    if (documentId !== null) {
      const page = await prisma.document.findFirst({ where: { id: documentId, deleted_at: null }, select: { id: true } });
      if (!page) throw httpError("Page introuvable", 404);
    }
    const conversation = await prisma.conversation.create({
      data: { documentId, authorId: req.user.id },
      select: { id: true, title: true, documentId: true, created_at: true, updated_at: true },
    });
    res.status(201).json(conversation);
  } catch (error) {
    next(error);
  }
};

export const getConversation = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    const { document, ...conversation } = await ownConversation(req);
    const rows = await prisma.aiMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { id: "asc" } });
    res.json({ ...conversation, document, messages: toDisplayMessages(rows), turns: await turnsOf(conversation.id) });
  } catch (error) {
    next(error);
  }
};

/** Renames a conversation and/or chooses its model (`model: null` goes back to the workspace's). */
export const renameConversation = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    const conversation = await ownConversation(req);
    const data: { title?: string; model?: string | null } = {};
    if (req.body?.title !== undefined) {
      const title = typeof req.body.title === "string" ? req.body.title.trim().slice(0, 120) : "";
      if (!title) throw httpError("Titre requis");
      data.title = title;
    }
    if (req.body?.model !== undefined) {
      const model = req.body.model;
      if (model !== null && (typeof model !== "string" || !/^[\w.\-/:]{1,120}$/.test(model))) throw httpError("Modèle invalide");
      data.model = model;
    }
    if (!Object.keys(data).length) throw httpError("Titre requis");
    res.json(await prisma.conversation.update({ where: { id: conversation.id }, data }));
  } catch (error) {
    next(error);
  }
};

export const deleteConversation = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    const conversation = await ownConversation(req);
    await prisma.conversation.delete({ where: { id: conversation.id } });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};

/**
 * Sends a message (text + optional attachments) and runs the assistant, tools included.
 * The reply is streamed as server-sent events: `text` deltas, `tool` / `action` progress,
 * then `done` with the whole conversation and the ids of pages the assistant changed
 * (or `error`). Validation errors happen before the stream starts and stay plain JSON.
 */
// Conversations with a turn in progress (one API process: memory is enough). A second
// message would interleave its rows with the running turn and corrupt the history.
const busyConversations = new Set<number>();

export const sendMessage = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  let locked: number | undefined;
  try {
    const conversation = await ownConversation(req);
    if (busyConversations.has(conversation.id)) throw httpError("Une réponse est déjà en cours dans cette conversation.", 409);
    const wait = aiMessageBudget.retryAfter(`user:${req.user.id}`);
    if (wait > 0) {
      res.setHeader("Retry-After", String(wait));
      throw httpError(`Limite de messages à l’assistant atteinte : réessayez dans ${Math.ceil(wait / 60)} min.`, 429);
    }
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const attachments: Attachment[] = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
    if (!text && !attachments.length) throw httpError("Message vide");
    // Pages mentioned with @: their content goes with the message (only pages that exist).
    const mentioned = await mentionedPageParts(req.body?.pageIds);
    if (attachments.length > MAX_ATTACHMENTS) throw httpError(`${MAX_ATTACHMENTS} fichiers maximum par message.`);
    const parts = [...mentioned.parts, ...attachments.map(attachmentToPart)];
    // The conversation's own model when one was chosen.
    const config = await getAiConfig().then((workspace) => ({ ...workspace, textModel: conversation.model ?? workspace.textModel }));
    await assertBudget(req.user.id);
    const ctx = await toolContext(req);
    busyConversations.add(conversation.id);
    locked = conversation.id;
    aiMessageBudget.fail(`user:${req.user.id}`);

    // A new conversation is first titled after its message, then the model gives it a short
    // title while it answers (sent with `done`); without one, the first words stay.
    const isNew = conversation.title === "Nouvelle conversation" && Boolean(text);
    if (isNew) await prisma.conversation.update({ where: { id: conversation.id }, data: { title: text.slice(0, 60) } });
    const titling = isNew
      ? conversationTitle(config, text)
          .then(async (title) => (title ? (await prisma.conversation.update({ where: { id: conversation.id }, data: { title } })).title : null))
          .catch(() => null)
      : Promise.resolve(null);

    res.status(200).set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Stops nginx from buffering the stream.
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    const send = (event: object) => {
      if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    // Closing the chat (or the tab) stops the model instead of paying for an unread answer.
    const abort = new AbortController();
    res.on("close", () => !res.writableEnded && abort.abort());

    // What this reply does to pages is recorded at the end, so it can be undone from the chat.
    const startedAt = new Date(Date.now() - 1);
    const lastRow = await prisma.aiMessage.findFirst({ where: { conversationId: conversation.id }, orderBy: { id: "desc" }, select: { id: true } });
    const finish = async (usage?: { tokensIn: number; tokensOut: number; cost: number }) => {
      await recordUsage(req.user.id, usage).catch((error) => console.error("Could not record AI usage:", error));
      if (ctx.changed.size) await recordTurn(conversation.id, lastRow?.id ?? 0, startedAt, [...ctx.changed]).catch((error) => console.error("Could not record the reply's changes:", error));
      const updated = await prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          updated_at: new Date(),
          ...(usage && { tokens_in: { increment: usage.tokensIn }, tokens_out: { increment: usage.tokensOut }, cost: { increment: usage.cost } }),
        },
      });
      const rows = await prisma.aiMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { id: "asc" } });
      return {
        messages: toDisplayMessages(rows),
        turns: await turnsOf(conversation.id),
        changedDocumentIds: [...ctx.changed],
        treeChanged: Boolean(ctx.treeChanged),
        ...(typeof updated?.tokens_in === "number" && { usage: { tokensIn: updated.tokens_in, tokensOut: updated.tokens_out, cost: updated.cost } }),
      };
    };
    try {
      const usage = await runTurn({
        conversationId: conversation.id,
        page: conversation.document,
        userMessage: { role: "user", content: parts.length ? [{ type: "text", text: text || "(voir les fichiers joints)" }, ...parts] : text },
        attachmentNames: [...mentioned.names, ...attachments.map((a) => a.name)],
        ctx,
        config,
        emit: send,
        signal: abort.signal,
      });
      const title = await titling;
      send({ type: "done", ...(await finish(usage ?? undefined)), ...(title && { title }) });
    } catch (error) {
      if (!abort.signal.aborted) {
        console.error(error);
        // Tools may already have changed pages: report them with the error.
        send({ type: "error", message: toHttpError(error).message, ...(await finish().catch(() => ({}))) });
      }
    }
    res.end();
  } catch (error) {
    next(error);
  } finally {
    if (locked !== undefined) busyConversations.delete(locked);
  }
};

/** The AI reads an image or a PDF of a page and returns its text or its tasks (Markdown). */
export const extractAttachment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { documentId, kind, id, mode } = req.body ?? {};
    const page = await prisma.document.findFirst({ where: { id: Number(documentId) || 0, deleted_at: null }, select: { id: true } });
    if (!page) throw httpError("Page introuvable", 404);
    if (kind !== "image" && kind !== "file") throw httpError("Source invalide.");
    if (mode !== "text" && mode !== "tasks") throw httpError("Mode invalide (text ou tasks).");
    if (typeof id !== "string") throw httpError("Fichier invalide.");
    await assertBudget(req.user.id);
    let usage: Usage | undefined;
    const markdown = await extractFromAttachment(await getAiConfig(), page.id, kind, id, mode, (reported) => (usage = reported));
    await recordUsage(req.user.id, usage).catch(() => undefined);
    res.json({ markdown });
  } catch (error) {
    next(error);
  }
};

/** Semantic search status (embedding model, pages indexed) and the available models. */
export const getSemanticStatus = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const [status, models] = await Promise.all([indexStatus(), listEmbeddingModels().catch(() => [])]);
    res.json({ ...status, models });
  } catch (error) {
    next(error);
  }
};

/** Indexes now what is not indexed yet (after choosing a model). */
export const reindexSemantic = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    if (!(await embeddingConfig())) throw httpError("Choisissez d’abord un modèle d’embeddings.");
    await appQueue.add("embed-sync", {}, { removeOnComplete: true, removeOnFail: true });
    res.status(202).json({ ok: true });
  } catch (error) {
    next(error);
  }
};

/** This month's AI usage and budget of the signed-in user. */
export const getBudget = async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await budgetOf(req.user.id));
  } catch (error) {
    next(error);
  }
};

/** Administrators: every user's usage this month, and their own budget. */
export const listBudgets = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const users = await prisma.user.findMany({ select: { id: true, username: true, aiMonthlyTokens: true }, orderBy: { username: "asc" } });
    res.json(await Promise.all(users.map(async (user) => ({ id: user.id, username: user.username, ownLimit: user.aiMonthlyTokens, ...(await budgetOf(user.id)) }))));
  } catch (error) {
    next(error);
  }
};

/** Administrators: a user's own monthly budget (null: the workspace's default). */
export const setUserBudget = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    const raw = req.body?.monthlyTokens;
    const monthlyTokens = raw === null || raw === "" || raw === undefined ? null : Math.max(0, Math.trunc(Number(raw)));
    if (monthlyTokens !== null && !Number.isFinite(monthlyTokens)) throw httpError("Budget invalide.");
    await prisma.user.update({ where: { id: parseInt(req.params.id, 10) }, data: { aiMonthlyTokens: monthlyTokens } });
    res.json(await budgetOf(parseInt(req.params.id, 10)));
  } catch (error) {
    next(error);
  }
};

/** Undoes what an assistant reply did to pages ({ force } also undoes pages edited since). */
export const undoAiTurn = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    res.json(await undoTurn(parseInt(req.params.id, 10), req.user.id, req.body?.force === true));
  } catch (error) {
    next(error);
  }
};

/** An AI action on a selection of a page (summarize, translate…): returns the new text. */
export const transformSelection = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { action, text, language } = req.body ?? {};
    if (!isTransform(action)) throw httpError("Action inconnue.");
    if (typeof text !== "string" || !text.trim()) throw httpError("Sélectionnez du texte.");
    const wait = aiMessageBudget.retryAfter(`user:${req.user.id}`);
    if (wait > 0) throw httpError(`Limite de messages à l’assistant atteinte : réessayez dans ${Math.ceil(wait / 60)} min.`, 429);
    await assertBudget(req.user.id);
    aiMessageBudget.fail(`user:${req.user.id}`);
    let usage: Usage | undefined;
    const result = await transformText(await getAiConfig(), action, text, typeof language === "string" ? language.slice(0, 40) : "", (reported) => (usage = reported));
    await recordUsage(req.user.id, usage).catch(() => undefined);
    res.json({ result });
  } catch (error) {
    next(error);
  }
};

// ---- Images ----

/** Generates an image with the configured image model and stores it in the page, like an upload. */
export const generateImage = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    const documentId = Number(req.body?.documentId);
    const page = await prisma.document.findFirst({ where: { id: documentId, deleted_at: null }, select: { id: true, type: true } });
    if (!page) throw httpError("Page introuvable", 404);
    if (!prompt) throw httpError("Décris l’image à générer.");
    if (page.type !== "TEXT") throw httpError("Les images sont réservées aux pages texte.");

    const prepared = await prepareImage(await generateWithOpenRouter(await getAiConfig(), prompt));
    const imageId = randomUUID();
    await storeImage(page.id, imageId, prepared.data);
    try {
      const image = await prisma.documentImage.create({
        data: {
          id: imageId,
          documentId: page.id,
          filename: `ia-${prompt.slice(0, 60)}.webp`,
          mimeType: prepared.mimeType,
          size: prepared.data.length,
          width: prepared.width,
          height: prepared.height,
        },
      });
      res.status(201).json({ ...image, url: `/api/documents/${page.id}/images/${image.id}` });
    } catch (error) {
      await removeImage(page.id, imageId);
      throw error;
    }
  } catch (error) {
    next(error);
  }
};
