import { prisma } from "../config/prismaClient";
import { generateCards } from "../ai/flashcards";
import { getAiConfig, type Usage } from "../ai/openrouter";
import { httpError, notFound } from "../utils/httpError";
import { GRADES, nextIntervals, schedule, type Grade } from "../utils/flashcards";
import { assertBudget, recordUsage } from "./aiBudgetService";
import { ACTIVE } from "./documentService";

// Revision cards: each user has their own cards (and progress) for any page.

const MAX_CARDS_PER_PAGE = 500;

const findPage = async (documentId: unknown) => {
  const page = await prisma.document.findFirst({ where: { id: Number(documentId) || 0, ...ACTIVE }, select: { id: true, title: true, text: true, type: true } });
  if (!page) throw notFound("Page introuvable");
  return page;
};

const ownCard = async (userId: number, id: number) => {
  const card = await prisma.flashcard.findFirst({ where: { id, userId } });
  if (!card) throw notFound("Carte introuvable");
  return card;
};

const cleanText = (value: unknown, field: string, max: number) => {
  if (typeof value !== "string" || !value.trim()) throw httpError(`${field} requise.`);
  return value.trim().slice(0, max);
};

const withIntervals = <T extends { interval: number; ease: number; reps: number; lapses: number }>(card: T) => ({ ...card, next: nextIntervals(card) });

/** The user's decks (one per page) with their card and due counts, or one page's cards. */
export const listCards = async (userId: number, documentId?: number) => {
  if (documentId !== undefined) {
    const cards = await prisma.flashcard.findMany({ where: { userId, documentId }, orderBy: { created_at: "asc" } });
    return { cards: cards.map(withIntervals) };
  }
  const now = new Date();
  const [totals, due] = await Promise.all([
    prisma.flashcard.groupBy({ by: ["documentId"], where: { userId, document: ACTIVE }, _count: { _all: true } }),
    prisma.flashcard.groupBy({ by: ["documentId"], where: { userId, due: { lte: now }, document: ACTIVE }, _count: { _all: true } }),
  ]);
  const pages = await prisma.document.findMany({ where: { id: { in: totals.map((row) => row.documentId) } }, select: { id: true, title: true, icon: true } });
  const dueBy = new Map(due.map((row) => [row.documentId, row._count._all]));
  return {
    decks: totals
      .map((row) => {
        const page = pages.find((item) => item.id === row.documentId);
        return { documentId: row.documentId, title: page?.title ?? "", icon: page?.icon ?? null, total: row._count._all, due: dueBy.get(row.documentId) ?? 0 };
      })
      .sort((a, b) => b.due - a.due || a.title.localeCompare(b.title, "fr")),
  };
};

/** Cards to review now (all pages, or one), oldest due first. */
export const dueCards = async (userId: number, documentId?: number) => {
  const cards = await prisma.flashcard.findMany({
    where: { userId, due: { lte: new Date() }, document: ACTIVE, ...(documentId !== undefined && { documentId }) },
    orderBy: { due: "asc" },
    take: 200,
    include: { document: { select: { title: true, icon: true } } },
  });
  return { cards: cards.map(withIntervals) };
};

export const dueCount = async (userId: number) => ({ due: await prisma.flashcard.count({ where: { userId, due: { lte: new Date() }, document: ACTIVE } }) });

export const createCard = async (userId: number, body: { documentId?: unknown; question?: unknown; answer?: unknown }) => {
  const page = await findPage(body.documentId);
  if ((await prisma.flashcard.count({ where: { userId, documentId: page.id } })) >= MAX_CARDS_PER_PAGE) throw httpError(`${MAX_CARDS_PER_PAGE} cartes au plus par page.`);
  return withIntervals(await prisma.flashcard.create({ data: { userId, documentId: page.id, question: cleanText(body.question, "Question", 1000), answer: cleanText(body.answer, "Réponse", 4000) } }));
};

export const updateCard = async (userId: number, id: number, body: { question?: unknown; answer?: unknown }) => {
  await ownCard(userId, id);
  return withIntervals(await prisma.flashcard.update({
    where: { id },
    data: { ...(body.question !== undefined && { question: cleanText(body.question, "Question", 1000) }), ...(body.answer !== undefined && { answer: cleanText(body.answer, "Réponse", 4000) }) },
  }));
};

export const deleteCard = async (userId: number, id: number) => {
  await ownCard(userId, id);
  await prisma.flashcard.delete({ where: { id } });
  return { ok: true };
};

export const reviewCard = async (userId: number, id: number, grade: unknown) => {
  if (!GRADES.includes(grade as Grade)) throw httpError("Réponse invalide (again, hard, good ou easy).");
  const card = await ownCard(userId, id);
  const next = schedule(card, grade as Grade);
  return withIntervals(await prisma.flashcard.update({ where: { id }, data: next }));
};

/** Cards written by the AI from a page; questions the user already has are skipped. */
export const generateForPage = async (userId: number, documentId: unknown) => {
  const page = await findPage(documentId);
  if (page.type !== "TEXT") throw httpError("Les cartes se génèrent depuis une page texte.");
  if (!page.text.trim()) throw httpError("La page est vide.");
  await assertBudget(userId);
  let usage: Usage | undefined;
  const cards = await generateCards(await getAiConfig(), page.title, page.text, (reported) => (usage = reported));
  await recordUsage(userId, usage).catch(() => undefined);
  const existing = new Set((await prisma.flashcard.findMany({ where: { userId, documentId: page.id }, select: { question: true } })).map((card) => card.question.toLowerCase()));
  const fresh = cards.filter((card) => !existing.has(card.question.toLowerCase())).slice(0, Math.max(0, MAX_CARDS_PER_PAGE - existing.size));
  if (fresh.length) await prisma.flashcard.createMany({ data: fresh.map((card) => ({ ...card, userId, documentId: page.id })) });
  return { created: fresh.length, skipped: cards.length - fresh.length };
};
