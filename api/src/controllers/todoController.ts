import { NextFunction, Request, Response } from "express";
import { agenda, setTodoCompleted } from "../services/todoService";
import { todayIn } from "../utils/todos";

// Tasks across to-do pages ("Aujourd'hui").

export const getAgenda = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ today: todayIn(), items: await agenda() });
  } catch (error) {
    next(error);
  }
};

export const completeTodo = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    res.json(await setTodoCompleted(parseInt(req.params.documentId, 10), String(req.params.todoId), req.body?.completed !== false, req.user.id));
  } catch (error) {
    next(error);
  }
};
