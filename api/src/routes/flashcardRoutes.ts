import { Router, type NextFunction, type Request, type Response } from "express";
import { requirePermission } from "../middlewares/permissionsMiddleware";
import { createCard, deleteCard, dueCards, dueCount, generateForPage, listCards, reviewCard, updateCard } from "../services/flashcardService";

// /api/flashcards: the signed-in user's revision cards.
const router = Router();

const handle = (run: (req: Request) => Promise<unknown>, status = 200) => (req: Request, res: Response, next: NextFunction) => {
  run(req).then((result) => res.status(status).json(result), next);
};
const pageFilter = (req: Request) => (req.query.documentId === undefined ? undefined : Number(req.query.documentId) || 0);

router.get("/", handle((req) => listCards(req.user.id, pageFilter(req))));
router.get("/review", handle((req) => dueCards(req.user.id, pageFilter(req))));
router.get("/count", handle((req) => dueCount(req.user.id)));
router.post("/", handle((req) => createCard(req.user.id, req.body ?? {}), 201));
router.post("/generate", requirePermission("useAiChatBot"), handle((req) => generateForPage(req.user.id, req.body?.documentId), 201));
router.patch("/:id", handle((req) => updateCard(req.user.id, Number(req.params.id), req.body ?? {})));
router.delete("/:id", handle((req) => deleteCard(req.user.id, Number(req.params.id))));
router.post("/:id/review", handle((req) => reviewCard(req.user.id, Number(req.params.id), req.body?.grade)));

export default router;
