import { Router } from "express";
import { completeTodo, getAgenda } from "../controllers/todoController";
import { requirePermission } from "../middlewares/permissionsMiddleware";

const router = Router();

router.get("/agenda", getAgenda);
router.post("/:documentId/:todoId", requirePermission("modifyDocument"), completeTodo);

export default router;
