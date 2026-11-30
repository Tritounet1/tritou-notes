import express, { Router } from "express";
import {
  createScraper,
  deleteScraper,
  getScraperById,
  getScrapers,
  updateScraper,
} from "../controllers/scraperController";
import { requirePermission } from "../middlewares/permissionsMiddleware";

import { exportScrapers, importScrapers } from "../services/scrapingArchiveService";

const router = Router();

router.get("/", requirePermission("accessScrapersPage"), getScrapers);
router.get("/export", requirePermission("accessScrapersPage"), (req, res, next) => {
  exportScrapers()
    .then((data) => res.set("Content-Disposition", 'attachment; filename="scrapers.json"').json(data))
    .catch(next);
});
router.post("/import", requirePermission("modifyScraper"), express.json({ limit: "10mb" }), (req, res, next) => {
  importScrapers(req.body)
    .then((result) => res.status(201).json(result))
    .catch(next);
});
router.get("/:id", requirePermission("accessScrapersPage"), getScraperById);
router.post("/", requirePermission("modifyScraper"), createScraper);
router.put("/:id", requirePermission("modifyScraper"), updateScraper);
router.delete("/:id", requirePermission("deleteScraper"), deleteScraper);

export default router;
