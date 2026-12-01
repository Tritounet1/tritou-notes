import { Router } from "express";
import {
  createDocument,
  deleteDocument,
  getDocumentById,
  getDocumentScheduler,
  getDocuments,
  updateDocument,
} from "../controllers/documentController";
import { requirePermission } from "../middlewares/permissionsMiddleware";
import { getPageGraph, getShortcuts, searchDocuments, semanticDocuments, setFavorite } from "../controllers/shortcutController";
import { applyTemplate, getTemplates, linkDatabaseRoute, openDailyPage, syncDatabaseRoute } from "../controllers/templateController";

import { getDocumentImage, uploadDocumentImage } from "../controllers/documentImageController";
import { documentImageUpload } from "../middlewares/documentImageUpload";
import { getDocumentFile, uploadDocumentFile } from "../controllers/documentFileController";
import { documentFileUpload } from "../middlewares/documentFileUpload";

import { archiveUpload, exportWorkspace, importWorkspace } from "../controllers/workspaceArchiveController";

import { orderPages } from "../services/documentService";

const router = Router();
router.get("/:id/images/:imageId", getDocumentImage);
router.post("/:id/images", requirePermission("modifyDocument"), documentImageUpload, uploadDocumentImage);
router.get("/:id/files/:fileId", getDocumentFile);
router.post("/:id/files", requirePermission("modifyDocument"), documentFileUpload, uploadDocumentFile);

router.get("/export", exportWorkspace);
router.post("/import", requirePermission("createDocument"), archiveUpload, importWorkspace);
// Reorders sibling pages (sidebar drag and drop): { ids } in their new order.
router.post("/order", requirePermission("modifyDocument"), (req, res, next) => {
  orderPages(Array.isArray(req.body?.ids) ? req.body.ids : [])
    .then((result) => res.json(result))
    .catch(next);
});
router.get("/", getDocuments);
router.get("/shortcuts", getShortcuts);
router.get("/search", searchDocuments);
router.get("/semantic", semanticDocuments);
router.get("/graph", getPageGraph);
router.get("/templates", getTemplates);
router.post("/daily", requirePermission("createDocument"), openDailyPage);
router.post("/:id/template", requirePermission("modifyDocument"), applyTemplate);
router.put("/:id/source", requirePermission("modifyDocument"), linkDatabaseRoute);
router.post("/:id/sync", requirePermission("modifyDocument"), syncDatabaseRoute);
router.put("/:id/favorite", setFavorite);
router.get("/:id", getDocumentById);
router.get("/:id/schedulers/:schedulerId", getDocumentScheduler);
router.post("/", requirePermission("createDocument"), createDocument);
router.put("/:id", requirePermission("modifyDocument"), updateDocument);
router.delete("/:id", requirePermission("deleteDocument"), deleteDocument);

export default router;
