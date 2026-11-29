import { Router } from "express";
import { deleteTrashed, emptyTheTrash, getTrash, restoreTrashed } from "../controllers/trashController";
import { requirePermission } from "../middlewares/permissionsMiddleware";

// Deleting pages (deleteDocument) is what puts them in the trash: the same permission manages it.
const router = Router();
const canDelete = requirePermission("deleteDocument");

router.get("/", canDelete, getTrash);
router.post("/:id/restore", canDelete, restoreTrashed);
router.delete("/:id", canDelete, deleteTrashed);
router.delete("/", canDelete, emptyTheTrash);

export default router;
