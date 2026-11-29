import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import { createAiSchedule, deleteAiSchedule, runAiScheduleNow, updateAiSchedule } from "../services/aiScheduleService";

// The current user's scheduled assistant runs.

export const listAiSchedules = async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json(await prisma.aiSchedule.findMany({ where: { userId: req.user.id }, orderBy: { created_at: "asc" } }));
  } catch (error) {
    next(error);
  }
};

export const postAiSchedule = async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(201).json(await createAiSchedule(req.user.id, req.body ?? {}));
  } catch (error) {
    next(error);
  }
};

export const patchAiSchedule = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    res.json(await updateAiSchedule(req.user.id, parseInt(req.params.id, 10), req.body ?? {}));
  } catch (error) {
    next(error);
  }
};

export const removeAiSchedule = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    await deleteAiSchedule(req.user.id, parseInt(req.params.id, 10));
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};

export const runAiScheduleRoute = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    await runAiScheduleNow(req.user.id, parseInt(req.params.id, 10));
    res.status(202).json({ queued: true });
  } catch (error) {
    next(error);
  }
};
