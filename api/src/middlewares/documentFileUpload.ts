import type { RequestHandler } from "express";
import multer from "multer";
import { MAX_FILE_SIZE } from "../utils/documentFileStorage";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 0, parts: 1, fieldNameSize: 50 },
}).single("file");

export const documentFileUpload: RequestHandler = (req, res, next) => {
  upload(req, res, (error) => {
    if (error) {
      const tooLarge = error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE";
      res.status(tooLarge ? 413 : 400).json({ message: tooLarge ? "Le fichier dépasse la limite de 25 Mo." : "Envoyez un seul fichier dans le champ file." });
      return;
    }
    next();
  });
};
