import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof import("node:fs/promises")>()), readFile: vi.fn(async () => Buffer.from("%PDF-1.4 facture")) }));
import { extractFromAttachment } from "../ai/extract";

const config = { apiKey: "key", textModel: "provider/model", imageModel: null };
const id = "0e7f6d2a-1b3c-4d5e-8f90-123456789abc";
const fetchMock = vi.fn();

beforeEach(() => {
  resetDatabase();
  fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: "```markdown\n- [ ] Payer la facture (15 décembre)\n```" } }] }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("AI extraction from attachments", () => {
  it("sends a page's PDF to the model and returns clean Markdown", async () => {
    db.documentFile.findUnique.mockResolvedValue({ id, documentId: 3, filename: "facture.pdf", mimeType: "application/pdf", size: 16 });
    expect(await extractFromAttachment(config, 3, "file", id, "tasks")).toBe("- [ ] Payer la facture (15 décembre)");
    const [, part] = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
    expect(part).toEqual({ type: "file", file: { filename: "facture.pdf", file_data: `data:application/pdf;base64,${Buffer.from("%PDF-1.4 facture").toString("base64")}` } });
  });

  it("reads images as images, and refuses files of another page or other types", async () => {
    db.documentImage.findUnique.mockResolvedValue({ id, documentId: 3 });
    await extractFromAttachment(config, 3, "image", id, "text");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content[1].type).toBe("image_url");
    db.documentFile.findUnique.mockResolvedValue({ id, documentId: 4, mimeType: "application/pdf" });
    await expect(extractFromAttachment(config, 3, "file", id, "text")).rejects.toMatchObject({ status: 404 });
    db.documentFile.findUnique.mockResolvedValue({ id, documentId: 3, mimeType: "application/octet-stream" });
    await expect(extractFromAttachment(config, 3, "file", id, "text")).rejects.toMatchObject({ status: 400 });
  });
});
