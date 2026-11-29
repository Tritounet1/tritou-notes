import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const storage = vi.hoisted(() => ({ storeFile: vi.fn(), removeFile: vi.fn() }));
vi.mock("../utils/documentFileStorage", async (original) => ({ ...(await original<typeof import("../utils/documentFileStorage")>()), ...storage }));
import * as files from "../controllers/documentFileController";
import { dispositionName, servedType } from "../utils/documentFileStorage";

const id = "0e7f6d2a-1b3c-4d5e-8f90-123456789abc";

beforeEach(() => {
  resetDatabase();
  storage.storeFile.mockReset().mockResolvedValue(undefined);
});

describe("page attachments", () => {
  it("recognises PDFs by their bytes and names files safely", () => {
    expect(servedType(Buffer.from("%PDF-1.7 ..."), "application/octet-stream")).toBe("application/pdf");
    expect(servedType(Buffer.from("<html>"), "application/pdf")).toBe("application/octet-stream");
    expect(dispositionName('Devis "final" é.pdf')).toBe(`filename="Devis _final_ _.pdf"; filename*=UTF-8''Devis%20%22final%22%20%C3%A9.pdf`);
  });

  it("stores a file of a text page", async () => {
    db.document.findFirst.mockResolvedValue({ id: 3, type: "TEXT" });
    db.documentFile.create.mockImplementation(async ({ data }: { data: object }) => data);
    const ctx = await call(files.uploadDocumentFile, {}, { params: { id: "3" }, file: { buffer: Buffer.from("%PDF-1.4"), originalname: "devis.pdf", mimetype: "application/pdf", size: 8 } } as never);
    expect(ctx.res.status).toHaveBeenCalledWith(201);
    expect(db.documentFile.create.mock.calls[0][0].data).toMatchObject({ documentId: 3, filename: "devis.pdf", mimeType: "application/pdf", size: 8 });
    expect(storage.storeFile).toHaveBeenCalledWith(3, expect.stringMatching(/^[0-9a-f-]{36}$/), expect.any(Buffer));
  });

  it("serves PDFs inline and everything else as a sandboxed download", async () => {
    db.documentFile.findUnique.mockResolvedValue({ id, documentId: 3, filename: "page.html", mimeType: "application/octet-stream", document: { public: false, deleted_at: null } });
    const ctx = await call(files.getDocumentFile, {}, { params: { id: "3", fileId: id } });
    const headers = ctx.set.mock.calls[0][0];
    expect(headers["Content-Type"]).toBe("application/octet-stream");
    expect(headers["Content-Disposition"]).toMatch(/^attachment;/);
    expect(headers["Content-Security-Policy"]).toContain("sandbox");

    db.documentFile.findUnique.mockResolvedValue({ id, documentId: 3, filename: "devis.pdf", mimeType: "application/pdf", document: { public: false, deleted_at: null } });
    const pdf = await call(files.getDocumentFile, {}, { params: { id: "3", fileId: id } });
    expect(pdf.set.mock.calls[0][0]["Content-Disposition"]).toMatch(/^inline;/);
  });

  it("hides files of private pages from signed-out readers", async () => {
    db.documentFile.findUnique.mockResolvedValue({ id, documentId: 3, filename: "x", mimeType: "application/pdf", document: { public: false, deleted_at: null } });
    const ctx = await call(files.getDocumentFile, {}, { params: { id: "3", fileId: id }, user: undefined });
    expect(ctx.res.status).toHaveBeenCalledWith(404);
  });
});
