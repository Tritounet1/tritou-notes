import { NextFunction, Request, Response } from "express";
import { addTodo, agenda, setTodoCompleted } from "../services/todoService";
import { prisma } from "../config/prismaClient";
import { todayIn } from "../utils/todos";

// Tasks across to-do pages ("Aujourd'hui").

export const getAgenda = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ today: todayIn(), items: await agenda() });
  } catch (error) {
    next(error);
  }
};

/** Quick add: a task at the end of a list ({ title, due?, priority? }). */
export const quickAddTodo = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    res.status(201).json(await addTodo(parseInt(req.params.documentId, 10), req.user.id, req.body ?? {}));
  } catch (error) {
    next(error);
  }
};

/** The to-do lists tasks can be added to. */
export const listTodoPages = async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await prisma.document.findMany({ where: { type: "TODO", deleted_at: null }, select: { id: true, title: true, icon: true }, orderBy: { last_update: "desc" } }));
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
