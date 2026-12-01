import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
import { completeText, embedTexts, listEmbeddingModels } from "../ai/openrouter";

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
const config = { apiKey: "k", textModel: "m", imageModel: null };

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("OpenRouter short calls", () => {
  it("completes a short text and reports its usage", async () => {
    fetchMock.mockResolvedValueOnce(reply({ choices: [{ message: { content: "Titre" } }], usage: { prompt_tokens: 3, completion_tokens: "x", cost: 0.01 } }));
    const onUsage = vi.fn();
    const controller = new AbortController();
    expect(await completeText(config, [{ role: "user", content: "hi" }], { signal: controller.signal, onUsage })).toBe("Titre");
    expect(onUsage).toHaveBeenCalledWith({ tokensIn: 3, tokensOut: 0, cost: 0.01 });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ model: "m", max_tokens: 60, stream: false });

    fetchMock.mockResolvedValueOnce(reply({ choices: [] }));
    expect(await completeText(config, [])).toBe("");
  });

  it("refuses without a model and reports OpenRouter errors", async () => {
    await expect(completeText({ ...config, textModel: null } as never, [])).rejects.toThrow("Aucun modèle texte");
    fetchMock.mockResolvedValueOnce(reply({ error: { message: "Bad key" } }, 401));
    await expect(completeText(config, [])).rejects.toThrow("OpenRouter : Bad key");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503, json: async () => { throw new Error("html"); } });
    await expect(completeText(config, [])).rejects.toThrow("OpenRouter a répondu 503");
  });

  it("embeds texts in their order, and rejects incomplete answers", async () => {
    fetchMock.mockResolvedValueOnce(reply({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }));
    expect(await embedTexts("k", "e", ["a", "b"])).toEqual([[1], [2]]);
    fetchMock.mockResolvedValueOnce(reply({ data: [{ index: 0, embedding: [1] }] }));
    await expect(embedTexts("k", "e", ["a", "b"])).rejects.toThrow("incomplète");
    fetchMock.mockResolvedValueOnce(reply({}));
    await expect(embedTexts("k", "e", ["a"])).rejects.toThrow("incomplète");
    fetchMock.mockResolvedValueOnce(reply({ error: { message: "quota" } }, 402));
    await expect(embedTexts("k", "e", ["a"])).rejects.toThrow("OpenRouter : quota");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => { throw new Error("html"); } });
    await expect(embedTexts("k", "e", ["a"])).rejects.toThrow("OpenRouter a répondu 500");
  });

  it("lists embedding models, named by id when unnamed", async () => {
    fetchMock.mockResolvedValueOnce(reply({ data: [{ id: "a/b", name: "B" }, { id: "c/d" }] }));
    expect(await listEmbeddingModels()).toEqual([{ id: "a/b", name: "B" }, { id: "c/d", name: "c/d" }]);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => { throw new Error("html"); } });
    expect(await listEmbeddingModels()).toEqual([]);
  });
});
