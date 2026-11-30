import express, { Router } from "express";
import {
  createScrapingScheduler,
  deleteScrapingScheduler,
  getScrapingScheduler,
  getScrapingSchedulerById,
  getScrapingSchedulerPreview,
  runScrapingScheduler,
  updateScrapingScheduler,
} from "../controllers/scrapingSchedulerController";
import { requirePermission } from "../middlewares/permissionsMiddleware";
import { schedulerChanges, schedulerHistoryCsv } from "../services/changesService";

import { exportSchedulers, importSchedulers } from "../services/scrapingArchiveService";

const router = Router();

router.get("/", requirePermission("accessScrapersPage"), getScrapingScheduler);
router.get("/export", requirePermission("accessScrapersPage"), (req, res, next) => {
  exportSchedulers()
    .then((data) => res.set("Content-Disposition", 'attachment; filename="planificateurs.json"').json(data))
    .catch(next);
});
router.post("/import", requirePermission("modifyScraperStatus"), express.json({ limit: "10mb" }), (req, res, next) => {
  importSchedulers(req.body)
    .then((result) => res.status(201).json(result))
    .catch(next);
});
router.get("/:id/preview", requirePermission("accessScrapersPage"), getScrapingSchedulerPreview);
router.get("/:id/changes", requirePermission("accessScrapersPage"), async (req, res, next) => {
  try {
    res.json(await schedulerChanges(parseInt(String(req.params.id), 10)));
  } catch (error) {
    next(error);
  }
});
router.get("/:id/history.csv", requirePermission("accessScrapersPage"), async (req, res, next) => {
  try {
    const csv = await schedulerHistoryCsv(parseInt(String(req.params.id), 10));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="planificateur-${parseInt(String(req.params.id), 10)}.csv"`);
    res.send("\uFEFF" + csv);
  } catch (error) {
    next(error);
  }
});
router.get("/:id", requirePermission("accessScrapersPage"), getScrapingSchedulerById);
router.post("/", requirePermission("modifyScraperStatus"), createScrapingScheduler);
// Running scrapes: same permission as launching one by hand (useScraper).
router.post("/:id/run", requirePermission("useScraper"), runScrapingScheduler);
router.put("/:id", requirePermission("modifyScraperStatus"), updateScrapingScheduler);
router.delete("/:id", requirePermission("modifyScraperStatus"), deleteScrapingScheduler);

export default router;
