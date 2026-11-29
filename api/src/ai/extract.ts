import { readFile } from "node:fs/promises";
import { prisma } from "../config/prismaClient";
import { filePath } from "../utils/documentFileStorage";
import { imagePath } from "../utils/documentImageStorage";
import { httpError, notFound } from "../utils/httpError";
import { completeText, type AiConfig, type ContentPart, type Usage } from "./openrouter";

// The AI reads an image or a PDF attached to a page and writes its text, or its tasks, in
// Markdown (inserted below the block by the editor).

const PROMPTS = {
  text: "Transcris fidèlement tout le texte de ce document, en Markdown : garde les titres, listes et tableaux, sans résumer, sans commentaire ni introduction.",
  tasks: "Liste les choses à faire présentes dans ce document (actions, demandes, échéances), en Markdown « - [ ] tâche », une par ligne, dans la langue du document. Ajoute l’échéance entre parenthèses quand elle est indiquée. Ne réponds que par la liste ; s’il n’y en a aucune, réponds « - [ ] (aucune tâche trouvée) ».",
} as const;

export type ExtractMode = keyof typeof PROMPTS;

const MAX_PDF_BYTES = 20 * 1024 * 1024;

/** The image or PDF of a page as a model input part. */
const sourcePart = async (documentId: number, kind: "image" | "file", id: string): Promise<ContentPart> => {
  if (kind === "image") {
    const image = await prisma.documentImage.findUnique({ where: { id } });
    if (!image || image.documentId !== documentId) throw notFound("Image introuvable");
    const data = await readFile(imagePath(documentId, id));
    return { type: "image_url", image_url: { url: `data:image/webp;base64,${data.toString("base64")}` } };
  }
  const file = await prisma.documentFile.findUnique({ where: { id } });
  if (!file || file.documentId !== documentId) throw notFound("Fichier introuvable");
  if (file.mimeType !== "application/pdf") throw httpError("Seuls les PDF et les images peuvent être lus par l’IA.");
  if (file.size > MAX_PDF_BYTES) throw httpError("Ce PDF dépasse 20 Mo : trop gros pour être lu par l’IA.", 413);
  const data = await readFile(filePath(documentId, id));
  return { type: "file", file: { filename: file.filename, file_data: `data:application/pdf;base64,${data.toString("base64")}` } };
};

export const extractFromAttachment = async (config: AiConfig, documentId: number, kind: "image" | "file", id: string, mode: ExtractMode, onUsage?: (usage: Usage) => void) => {
  const part = await sourcePart(documentId, kind, id);
  const answer = await completeText(config, [{ role: "user", content: [{ type: "text", text: PROMPTS[mode] }, part] }], { maxTokens: mode === "text" ? 6000 : 1500, onUsage });
  // Models sometimes wrap Markdown in a code fence.
  return answer.trim().replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/, "$1").trim();
};
