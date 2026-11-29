import { afterEach, describe, expect, it, vi } from "vitest";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../ai/openrouter", async (original) => ({ ...(await original<typeof import("../ai/openrouter")>()), getAiConfig: async () => ({ apiKey: "key", textModel: "provider/model", imageModel: null }) }));
import * as ai from "../controllers/aiController";
import { aiMessageBudget } from "../utils/failureLimiter";

afterEach(() => {
  vi.unstubAllGlobals();
  aiMessageBudget.reset("user:7");
});

describe("AI actions on a selection", () => {
  it("transforms a selection with the configured model", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: "- [ ] Appeler Ana\n- [ ] Envoyer le devis" } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { json } = await call(ai.transformSelection, { action: "tasks", text: "Il faut appeler Ana puis envoyer le devis." });
    expect(json).toHaveBeenCalledWith({ result: "- [ ] Appeler Ana\n- [ ] Envoyer le devis" });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.messages[0].content).toContain("liste de tâches");
    expect(body.messages[1].content).toBe("Il faut appeler Ana puis envoyer le devis.");
  });

  it("refuses unknown actions and empty selections", async () => {
    expect((await call(ai.transformSelection, { action: "hack", text: "x" })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    expect((await call(ai.transformSelection, { action: "summarize", text: " " })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });
});
