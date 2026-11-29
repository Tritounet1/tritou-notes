import express, { Router } from "express";
import {
  undoAiTurn,
  extractAttachment,
  getSemanticStatus,
  reindexSemantic,
  getBudget,
  listBudgets,
  setUserBudget,
  transformSelection,
  createConversation,
  deleteConversation,
  generateImage,
  getAiStatus,
  getConversation,
  getModels,
  getTextModels,
  listConversations,
  searchConversations,
  renameConversation,
  sendMessage,
} from "../controllers/aiController";
import { listAiSchedules, patchAiSchedule, postAiSchedule, removeAiSchedule, runAiScheduleRoute } from "../controllers/aiScheduleController";
import { adminMiddleware } from "../middlewares/adminMiddleware";
import { requirePermission } from "../middlewares/permissionsMiddleware";

const router = Router();

// Small JSON bodies everywhere, except for messages: attachments travel there as base64
// data URLs (5 files × 10 MB = ~67 MB once encoded).
const smallBody = express.json();
const messageBody = express.json({ limit: "70mb" });

const canChat = requirePermission("useAiChatBot");

router.use(/^(?!\/conversations\/[^/]+\/messages$)/, smallBody);

router.get("/status", canChat, getAiStatus);
router.get("/models", adminMiddleware(), getModels);
router.get("/text-models", canChat, getTextModels);
router.get("/conversations", canChat, listConversations);
router.get("/conversations/search", canChat, searchConversations);
router.post("/conversations", canChat, createConversation);
router.get("/conversations/:id", canChat, getConversation);
router.patch("/conversations/:id", canChat, renameConversation);
router.delete("/conversations/:id", canChat, deleteConversation);
router.post("/conversations/:id/messages", canChat, messageBody, sendMessage);
router.post("/turns/:id/undo", canChat, undoAiTurn);
router.post("/transform", canChat, transformSelection);
router.post("/extract", requirePermission("useAiChatBot", "modifyDocument"), extractAttachment);
router.get("/budget", getBudget);
router.get("/semantic", adminMiddleware(), getSemanticStatus);
router.post("/semantic/reindex", adminMiddleware(), reindexSemantic);
router.get("/budgets", adminMiddleware(), listBudgets);
router.put("/budgets/:id", adminMiddleware(), setUserBudget);
router.get("/schedules", canChat, listAiSchedules);
router.post("/schedules", canChat, postAiSchedule);
router.patch("/schedules/:id", canChat, patchAiSchedule);
router.delete("/schedules/:id", canChat, removeAiSchedule);
router.post("/schedules/:id/run", canChat, runAiScheduleRoute);
router.post("/images", requirePermission("useAiChatBot", "modifyDocument"), generateImage);

export default router;
