import { NextFunction, Request, Response } from "express";
import { emptyTrash, listTrash, purgeTrashedDocument, restoreDocumentTree } from "../services/documentService";

// The trash: pages deleted less than 30 days ago, with their sub-pages.

export const getTrash = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await listTrash());
  } catch (error) {
    next(error);
  }
};

export const restoreTrashed = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    const { page, restored, movedToRoot } = await restoreDocumentTree(parseInt(req.params.id, 10));
    res.json({ id: page.id, title: page.title, restored, movedToRoot });
  } catch (error) {
    next(error);
  }
};

export const deleteTrashed = async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
  try {
    const { page, subtree } = await purgeTrashedDocument(parseInt(req.params.id, 10));
    res.json({ id: page.id, deleted: subtree.length });
  } catch (error) {
    next(error);
  }
};

export const emptyTheTrash = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ deleted: await emptyTrash() });
  } catch (error) {
    next(error);
  }
};
