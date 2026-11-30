import { Router } from "express";
import { completeTodo, getAgenda, listTodoPages, quickAddTodo } from "../controllers/todoController";
import { requirePermission } from "../middlewares/permissionsMiddleware";

const router = Router();

router.get("/agenda", getAgenda);
router.get("/lists", listTodoPages);
router.post("/:documentId", requirePermission("modifyDocument"), quickAddTodo);
router.post("/:documentId/:todoId", requirePermission("modifyDocument"), completeTodo);

export default router;
