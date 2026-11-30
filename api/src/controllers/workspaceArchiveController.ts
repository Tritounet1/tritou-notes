import type { NextFunction, Request, RequestHandler, Response } from "express";
import multer from "multer";
import { buildWorkspaceArchive, importWorkspaceArchive, MAX_ARCHIVE_SIZE } from "../services/workspaceArchiveService";

// GET /api/documents/export: the workspace as a .zip; POST /api/documents/import: one back.

export const exportWorkspace = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { data } = await buildWorkspaceArchive();
    const day = new Date().toISOString().slice(0, 10);
    res.set("Content-Type", "application/zip");
    res.set("Content-Disposition", `attachment; filename="tritou-notes-${day}.zip"`);
    res.send(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  } catch (error) {
    next(error);
  }
};

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ARCHIVE_SIZE, files: 1, fields: 0, parts: 1, fieldNameSize: 50 } }).single("archive");

export const archiveUpload: RequestHandler = (req, res, next) => {
  upload(req, res, (error) => {
    if (error) {
      const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      res.status(tooLarge ? 413 : 400).json({ message: tooLarge ? "L’archive dépasse 300 Mo." : "Envoyez une archive .zip dans le champ archive." });
      return;
    }
    next();
  });
};

export const importWorkspace = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.file) {
      res.status(400).json({ message: "Envoyez une archive .zip dans le champ archive." });
      return;
    }
    res.status(201).json(await importWorkspaceArchive(new Uint8Array(req.file.buffer), req.user.id));
  } catch (error) {
    next(error);
  }
};
