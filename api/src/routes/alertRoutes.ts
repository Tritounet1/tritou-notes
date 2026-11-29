import { Router } from "express";
import { createAlert, deleteAlert, listAlerts, updateAlert } from "../controllers/alertController";
import { requirePermission } from "../middlewares/permissionsMiddleware";

// Alerts watch schedulers: same access as the scraping pages.
const router = Router();
const canWatch = requirePermission("accessScrapersPage");

router.get("/", canWatch, listAlerts);
router.post("/", canWatch, createAlert);
router.patch("/:id", canWatch, updateAlert);
router.delete("/:id", canWatch, deleteAlert);

export default router;
