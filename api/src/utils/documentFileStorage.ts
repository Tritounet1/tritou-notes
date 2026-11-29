import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Files attached to pages: stored as-is (no extension) under the page's folder, next to its
// images (IMAGE_STORAGE_PATH/<page>/files/<id>), removed with the page.

export const MAX_FILE_SIZE = 25 * 1024 * 1024;
export const FILE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const root = () => resolve(process.env.IMAGE_STORAGE_PATH || "./uploads/images");

export const filePath = (documentId: number, fileId: string) => {
  if (!Number.isSafeInteger(documentId) || documentId <= 0 || !FILE_ID_PATTERN.test(fileId)) throw new Error("Invalid file reference");
  return join(root(), String(documentId), "files", fileId);
};

/** The content type a file is served with: only PDFs are shown in the browser, all else downloads. */
export const servedType = (data: Buffer | null, declared: string) => {
  if (data ? data.subarray(0, 5).toString("ascii") === "%PDF-" : declared === "application/pdf") return "application/pdf";
  return "application/octet-stream";
};

/** A safe file name for Content-Disposition (RFC 5987). */
export const dispositionName = (name: string) => `filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`;

export const storeFile = async (documentId: number, fileId: string, data: Buffer) => {
  const path = filePath(documentId, fileId);
  await mkdir(join(root(), String(documentId), "files"), { recursive: true, mode: 0o700 });
  await writeFile(path, data, { flag: "wx", mode: 0o600 });
};

export const removeFile = (documentId: number, fileId: string) => rm(filePath(documentId, fileId), { force: true });
