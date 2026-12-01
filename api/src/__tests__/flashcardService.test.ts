import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/queue", () => ({ scrapeQueue: {}, appQueue: {} }));
const ai = vi.hoisted(() => ({ completeText: vi.fn(), getAiConfig: vi.fn() }));
vi.mock("../ai/openrouter", async (original) => ({ ...(await original<typeof import("../ai/openrouter")>()), ...ai }));
const budget = vi.hoisted(() => ({ assertBudget: vi.fn(), recordUsage: vi.fn() }));
vi.mock("../services/aiBudgetService", () => budget);
import { createCard, deleteCard, dueCards, generateForPage, listCards, reviewCard, updateCard } from "../services/flashcardService";
import { runTool } from "../ai/tools";

const card = { id: 5, userId: 7, documentId: 3, question: "DNS ?", answer: "Nom → IP", interval: 0, ease: 2.5, reps: 0, lapses: 0, due: new Date() };

beforeEach(() => {
  resetDatabase();
  ai.completeText.mockReset();
  ai.getAiConfig.mockReset().mockResolvedValue({ apiKey: "k", textModel: "m" });
  budget.assertBudget.mockReset().mockResolvedValue(undefined);
  budget.recordUsage.mockReset().mockResolvedValue(undefined);
  db.document.findFirst.mockResolvedValue({ id: 3, title: "DNS", text: "Le DNS traduit un nom en adresse IP.", type: "TEXT" });
});

describe("revision cards", () => {
  it("creates, edits and deletes the user's own cards", async () => {
    db.flashcard.count.mockResolvedValue(0);
    db.flashcard.create.mockImplementation(async ({ data }: { data: object }) => ({ ...card, ...data }));
    expect(await createCard(7, { documentId: 3, question: " DNS ? ", answer: "Nom → IP" })).toMatchObject({ question: "DNS ?", next: { again: "10 min", good: "1 j" } });
    await expect(createCard(7, { documentId: 3, question: "", answer: "x" })).rejects.toThrow(/Question requise/);
    db.flashcard.findFirst.mockResolvedValue(null);
    await expect(updateCard(7, 5, { answer: "x" })).rejects.toThrow(/introuvable/);
    db.flashcard.findFirst.mockResolvedValue(card);
    db.flashcard.update.mockImplementation(async ({ data }: { data: object }) => ({ ...card, ...data }));
    expect(await updateCard(7, 5, { answer: "Traduit un nom" })).toMatchObject({ answer: "Traduit un nom" });
    expect(db.flashcard.findFirst.mock.lastCall![0].where).toEqual({ id: 5, userId: 7 });
    expect(await deleteCard(7, 5)).toEqual({ ok: true });
  });

  it("schedules a reviewed card and refuses unknown answers", async () => {
    db.flashcard.findFirst.mockResolvedValue(card);
    db.flashcard.update.mockImplementation(async ({ data }: { data: object }) => ({ ...card, ...data }));
    expect(await reviewCard(7, 5, "good")).toMatchObject({ interval: 1, reps: 1 });
    await expect(reviewCard(7, 5, "perfect")).rejects.toThrow(/Réponse invalide/);
  });

  it("lists decks with due counts, and due cards", async () => {
    db.flashcard.groupBy.mockResolvedValueOnce([{ documentId: 3, _count: { _all: 4 } }]).mockResolvedValueOnce([{ documentId: 3, _count: { _all: 2 } }]);
    db.document.findMany.mockResolvedValue([{ id: 3, title: "DNS", icon: "📖" }]);
    expect(await listCards(7)).toEqual({ decks: [{ documentId: 3, title: "DNS", icon: "📖", total: 4, due: 2 }] });
    db.flashcard.groupBy.mockResolvedValueOnce([{ documentId: 3, _count: { _all: 4 } }, { documentId: 4, _count: { _all: 1 } }, { documentId: 5, _count: { _all: 1 } }]).mockResolvedValueOnce([]);
    db.document.findMany.mockResolvedValue([{ id: 3, title: "DNS", icon: null }, { id: 4, title: "Accords", icon: null }]);
    expect((await listCards(7)).decks!.map((deck) => deck.title)).toEqual(["", "Accords", "DNS"]);
    db.flashcard.findMany.mockResolvedValue([card]);
    expect((await dueCards(7, 3)).cards[0]).toMatchObject({ id: 5, next: { easy: "4 j" } });
    expect(db.flashcard.findMany.mock.lastCall![0].where).toMatchObject({ userId: 7, documentId: 3 });
  });

  it("generates cards with the AI, skipping questions already there", async () => {
    ai.completeText.mockImplementation(async (_config: unknown, _messages: unknown, options?: { onUsage?: (usage: object) => void }) => {
      options?.onUsage?.({ tokensIn: 5, tokensOut: 5, cost: 0 });
      return '[{"question":"DNS ?","answer":"Nom → IP"},{"question":"TTL ?","answer":"Durée du cache."}]';
    });
    budget.recordUsage.mockRejectedValue(new Error("db"));
    db.flashcard.findMany.mockResolvedValue([{ question: "dns ?" }]);
    expect(await generateForPage(7, 3)).toEqual({ created: 1, skipped: 1 });
    expect(db.flashcard.createMany.mock.calls[0][0].data).toEqual([{ question: "TTL ?", answer: "Durée du cache.", userId: 7, documentId: 3 }]);
    expect(budget.assertBudget).toHaveBeenCalledWith(7);
    db.document.findFirst.mockResolvedValue({ id: 3, title: "Vide", text: " ", type: "TEXT" });
    await expect(generateForPage(7, 3)).rejects.toThrow(/vide/);
  });

  it("lets the assistant add cards", async () => {
    db.flashcard.count.mockResolvedValue(0);
    db.flashcard.create.mockImplementation(async ({ data }: { data: object }) => ({ ...card, ...data }));
    const result = await runTool("add_flashcards", JSON.stringify({ id: 3, cards: [{ question: "TCP ?", answer: "Fiable." }] }), { userId: 7, isAdmin: true, permissions: null, changed: new Set() });
    expect(result).toMatchObject({ ok: true, output: { created: 1 } });
  });
});

describe("revision cards: edge cases", () => {
  it("lists one page's cards, counts due ones, and refuses unknown or full pages", async () => {
    const { listCards, dueCount, createCard: create, generateForPage: generate } = await import("../services/flashcardService");
    db.flashcard.findMany.mockResolvedValue([card]);
    expect((await listCards(7, 3)).cards).toHaveLength(1);
    db.flashcard.count.mockResolvedValue(4);
    expect(await dueCount(7)).toEqual({ due: 4 });
    db.flashcard.groupBy.mockResolvedValueOnce([{ documentId: 9, _count: { _all: 1 } }]).mockResolvedValueOnce([]);
    db.document.findMany.mockResolvedValue([]);
    expect((await listCards(7)).decks).toEqual([{ documentId: 9, title: "", icon: null, total: 1, due: 0 }]);
    db.flashcard.count.mockResolvedValue(500);
    await expect(create(7, { documentId: 3, question: "Q", answer: "A" })).rejects.toThrow(/500 cartes/);
    db.document.findFirst.mockResolvedValue(null);
    await expect(create(7, { documentId: 99, question: "Q", answer: "A" })).rejects.toThrow(/Page introuvable/);
    db.document.findFirst.mockResolvedValue({ id: 3, title: "Liste", text: "{}", type: "TODO" });
    await expect(generate(7, 3)).rejects.toThrow(/page texte/);
  });

  it("creates nothing when the AI only repeats existing questions", async () => {
    const { generateForPage: generate } = await import("../services/flashcardService");
    ai.completeText.mockResolvedValue('[{"question":"DNS ?","answer":"x"}]');
    db.flashcard.findMany.mockResolvedValue([{ question: "DNS ?" }]);
    expect(await generate(7, 3)).toEqual({ created: 0, skipped: 1 });
    expect(db.flashcard.createMany).not.toHaveBeenCalled();
  });
});
