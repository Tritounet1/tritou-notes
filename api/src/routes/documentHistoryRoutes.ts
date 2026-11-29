import { Router } from "express";
import { getDocumentHistoriesByDocumentId, nameVersion, restoreVersion, saveNamedVersion } from "../controllers/documentHistoryController";
import { requirePermission } from "../middlewares/permissionsMiddleware";

const router = Router();

router.get("/:id", getDocumentHistoriesByDocumentId);
router.post("/:id/named", requirePermission("modifyDocument"), saveNamedVersion);
router.put("/version/:versionId", requirePermission("modifyDocument"), nameVersion);
router.post("/version/:versionId/restore", requirePermission("modifyDocument"), restoreVersion);

export default router;
