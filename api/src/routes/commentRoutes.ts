import { Router } from "express";
import { createComment, deleteComment, getComments, getMentionable, updateComment } from "../controllers/commentController";

const router = Router();

router.get("/", getComments);
router.get("/people", getMentionable);
router.post("/", createComment);
router.put("/:id", updateComment);
router.delete("/:id", deleteComment);

export default router;
