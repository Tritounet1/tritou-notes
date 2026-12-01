import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const mocks = vi.hoisted(() => ({
  getAiConfig: vi.fn(),
  listTextModels: vi.fn(),
  listEmbeddingModels: vi.fn(),
  extract: vi.fn(),
  assertBudget: vi.fn(),
  budgetOf: vi.fn(),
  recordUsage: vi.fn(),
  indexStatus: vi.fn(),
  embeddingConfig: vi.fn(),
  add: vi.fn(),
  undoTurn: vi.fn(),
  transformText: vi.fn(),
}));
vi.mock("../ai/openrouter", () => ({ getAiConfig: mocks.getAiConfig, listTextModels: mocks.listTextModels, listImageModels: vi.fn(), generateImage: vi.fn(), listEmbeddingModels: mocks.listEmbeddingModels }));
vi.mock("../ai/extract", () => ({ extractFromAttachment: mocks.extract }));
vi.mock("../services/aiBudgetService", () => ({ assertBudget: mocks.assertBudget, budgetOf: mocks.budgetOf, recordUsage: mocks.recordUsage }));
vi.mock("../services/semanticService", () => ({ indexStatus: mocks.indexStatus, embeddingConfig: mocks.embeddingConfig }));
vi.mock("../config/queue", () => ({ appQueue: { add: mocks.add }, scrapeQueue: {} }));
vi.mock("../services/aiUndoService", () => ({ recordTurn: vi.fn(), turnsOf: vi.fn(), undoTurn: mocks.undoTurn }));
vi.mock("../ai/transform", () => ({ isTransform: (action: string) => action === "summarize", transformText: mocks.transformText }));
import * as ai from "../controllers/aiController";
import { aiMessageBudget } from "../utils/failureLimiter";

const config = { apiKey: "key", textModel: "m", imageModel: null };

beforeEach(() => {
  resetDatabase();
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.getAiConfig.mockResolvedValue(config);
  mocks.recordUsage.mockResolvedValue(undefined);
  mocks.budgetOf.mockResolvedValue({ used: 10, limit: 100 });
  aiMessageBudget.reset("user:7");
});

describe("AI controller extras", () => {
  it("caches the text models for the picker, and forwards errors", async () => {
    mocks.listTextModels.mockResolvedValue([{ id: "a", name: "A", pricing: null, extra: true }]);
    const first = await call(ai.getTextModels);
    expect(first.json).toHaveBeenCalledWith([{ id: "a", name: "A", pricing: null }]);
    await call(ai.getTextModels);
    expect(mocks.listTextModels).toHaveBeenCalledOnce();
  });

  it("extracts the text or tasks of an attachment", async () => {
    db.document.findFirst.mockResolvedValue(null);
    expect((await call(ai.extractAttachment, { documentId: 3 })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    db.document.findFirst.mockResolvedValue({ id: 3 });
    expect((await call(ai.extractAttachment, { documentId: 3, kind: "x" })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Source invalide." }));
    expect((await call(ai.extractAttachment, { documentId: 3, kind: "image", mode: "x" })).next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("Mode invalide") }));
    expect((await call(ai.extractAttachment, { documentId: 3, kind: "image", mode: "text", id: 4 })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Fichier invalide." }));
    mocks.extract.mockImplementation(async (_config, _page, _kind, _id, _mode, onUsage) => {
      onUsage({ tokensIn: 1, tokensOut: 1, cost: 0 });
      return "- [ ] Tâche";
    });
    mocks.recordUsage.mockRejectedValue(new Error("db"));
    const ok = await call(ai.extractAttachment, { documentId: 3, kind: "file", mode: "tasks", id: "f.pdf" });
    expect(ok.json).toHaveBeenCalledWith({ markdown: "- [ ] Tâche" });
    expect(mocks.recordUsage).toHaveBeenCalledWith(7, { tokensIn: 1, tokensOut: 1, cost: 0 });
  });

  it("reports the semantic index, even without the model list", async () => {
    mocks.indexStatus.mockResolvedValue({ indexed: 4 });
    mocks.listEmbeddingModels.mockRejectedValue(new Error("offline"));
    expect((await call(ai.getSemanticStatus)).json).toHaveBeenCalledWith({ indexed: 4, models: [] });
    mocks.indexStatus.mockRejectedValue(new Error("db"));
    expect((await call(ai.getSemanticStatus)).next).toHaveBeenCalledWith(expect.objectContaining({ message: "db" }));
  });

  it("reindexes only once a model is chosen", async () => {
    mocks.embeddingConfig.mockResolvedValue(null);
    expect((await call(ai.reindexSemantic)).next).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining("modèle d’embeddings") }));
    mocks.embeddingConfig.mockResolvedValue({ model: "e" });
    const ctx = await call(ai.reindexSemantic);
    expect(mocks.add).toHaveBeenCalledWith("embed-sync", {}, { removeOnComplete: true, removeOnFail: true });
    expect(ctx.status).toHaveBeenCalledWith(202);
  });

  it("reports budgets and sets a user's own", async () => {
    expect((await call(ai.getBudget)).json).toHaveBeenCalledWith({ used: 10, limit: 100 });
    mocks.budgetOf.mockRejectedValueOnce(new Error("db"));
    expect((await call(ai.getBudget)).next).toHaveBeenCalled();

    db.user.findMany.mockResolvedValue([{ id: 2, username: "bob", aiMonthlyTokens: 5 }]);
    expect((await call(ai.listBudgets)).json).toHaveBeenCalledWith([{ id: 2, username: "bob", ownLimit: 5, used: 10, limit: 100 }]);
    db.user.findMany.mockRejectedValue(new Error("db"));
    expect((await call(ai.listBudgets)).next).toHaveBeenCalled();

    await call(ai.setUserBudget, { monthlyTokens: "1500.7" }, { params: { id: "2" } });
    expect(db.user.update).toHaveBeenLastCalledWith({ where: { id: 2 }, data: { aiMonthlyTokens: 1500 } });
    await call(ai.setUserBudget, { monthlyTokens: "" }, { params: { id: "2" } });
    expect(db.user.update).toHaveBeenLastCalledWith({ where: { id: 2 }, data: { aiMonthlyTokens: null } });
    expect((await call(ai.setUserBudget, { monthlyTokens: "abc" }, { params: { id: "2" } })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Budget invalide." }));
  });

  it("undoes a reply, forced or not", async () => {
    mocks.undoTurn.mockResolvedValue({ restored: 2 });
    expect((await call(ai.undoAiTurn, { force: true }, { params: { id: "9" } })).json).toHaveBeenCalledWith({ restored: 2 });
    expect(mocks.undoTurn).toHaveBeenCalledWith(9, 7, true);
    mocks.undoTurn.mockRejectedValue(new Error("conflict"));
    expect((await call(ai.undoAiTurn, {}, { params: { id: "9" } })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "conflict" }));
    expect(mocks.undoTurn).toHaveBeenLastCalledWith(9, 7, false);
  });

  it("transforms a selection within the budget", async () => {
    expect((await call(ai.transformSelection, { action: "nope" })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Action inconnue." }));
    expect((await call(ai.transformSelection, { action: "summarize", text: " " })).next).toHaveBeenCalledWith(expect.objectContaining({ message: "Sélectionnez du texte." }));
    mocks.transformText.mockImplementation(async (_config, _action, _text, _language, onUsage) => {
      onUsage({ tokensIn: 1, tokensOut: 2, cost: 0 });
      return "Résumé";
    });
    mocks.recordUsage.mockRejectedValue(new Error("db"));
    const ok = await call(ai.transformSelection, { action: "summarize", text: "Long texte", language: 3 });
    expect(ok.json).toHaveBeenCalledWith({ result: "Résumé" });
    expect(mocks.transformText.mock.lastCall?.[3]).toBe("");
  });
});
