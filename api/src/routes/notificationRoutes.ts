import { Router } from "express";
import { clearNotifications, listNotifications, markRead, unreadCount } from "../controllers/notificationController";

// Each user's own notifications: no extra permission.
const router = Router();

router.get("/", listNotifications);
router.get("/unread", unreadCount);
router.post("/read", markRead);
router.post("/:id/read", markRead);
router.delete("/", clearNotifications);

export default router;
