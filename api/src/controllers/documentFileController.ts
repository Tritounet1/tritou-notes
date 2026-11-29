import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { prisma } from "../config/prismaClient";
import { dispositionName, FILE_ID_PATTERN, filePath, removeFile, servedType, storeFile } from "../utils/documentFileStorage";

// Files attached to text pages (::file[…]:: blocks).

export const uploadDocumentFile: RequestHandler = async (req, res, next) => {
  try {
    const documentId = Number(req.params.id);
    if (!Number.isSafeInteger(documentId) || documentId <= 0) { res.status(400).json({ message: "Identifiant du document invalide" }); return; }
    const document = await prisma.document.findFirst({ where: { id: documentId, deleted_at: null } });
    if (!document) { res.status(404).json({ message: "Document introuvable" }); return; }
    if (document.type !== "TEXT") { res.status(400).json({ message: "Les fichiers sont réservés aux pages texte." }); return; }
    if (!req.file?.buffer.length) { res.status(400).json({ message: "Un fichier est requis." }); return; }
    const id = randomUUID();
    await storeFile(documentId, id, req.file.buffer);
    try {
      const file = await prisma.documentFile.create({
        data: { id, documentId, filename: req.file.originalname.slice(0, 255) || "fichier", mimeType: servedType(req.file.buffer, req.file.mimetype), size: req.file.size },
      });
      res.status(201).json({ ...file, url: `/api/documents/${documentId}/files/${id}` });
    } catch (error) {
      await removeFile(documentId, id);
      throw error;
    }
  } catch (error) {
    next(error);
  }
};

export const getDocumentFile: RequestHandler = async (req, res, next) => {
  try {
    const documentId = Number(req.params.id);
    const fileId = String(req.params.fileId);
    if (!Number.isSafeInteger(documentId) || documentId <= 0 || !FILE_ID_PATTERN.test(fileId)) { res.status(400).json({ message: "Identifiant du fichier invalide" }); return; }
    const file = await prisma.documentFile.findUnique({ where: { id: fileId }, include: { document: { select: { public: true, deleted_at: true } } } });
    if (!file || file.documentId !== documentId || (!req.user && (!file.document.public || file.document.deleted_at))) { res.status(404).json({ message: "Fichier introuvable" }); return; }
    const pdf = file.mimeType === "application/pdf";
    // A PDF may be shown inline (preview); everything else is a download, never rendered.
    res.set({
      "Content-Type": pdf ? "application/pdf" : "application/octet-stream",
      "Content-Disposition": `${pdf && req.query.download === undefined ? "inline" : "attachment"}; ${dispositionName(file.filename)}`,
      "X-Content-Type-Options": "nosniff",
      // Browsers refuse to show a PDF in a sandboxed document: only downloads get the sandbox.
      ...(!pdf && { "Content-Security-Policy": "sandbox; default-src 'none'" }),
      "Cache-Control": "private, no-store",
      "Cross-Origin-Resource-Policy": "cross-origin",
    });
    res.sendFile(filePath(documentId, file.id), (error) => {
      if (!error) return;
      if (res.headersSent) return next(error);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") { res.status(404).json({ message: "Fichier introuvable" }); return; }
      next(error);
    });
  } catch (error) {
    next(error);
  }
};
