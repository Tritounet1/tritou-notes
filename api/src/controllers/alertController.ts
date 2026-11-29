import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import { Prisma } from "../generated/prisma/client";
import { describeAlert, parseAlert } from "../services/alertService";
import { notFound } from "../utils/httpError";

// The current user's scraping alerts (each user has their own).

const ownAlert = async (req: Request<Record<string, string>>) => {
  const alert = await prisma.schedulerAlert.findFirst({ where: { id: parseInt(req.params.id, 10), userId: req.user.id } });
  if (!alert) throw notFound("Alerte introuvable");
  return alert;
};

const withLabel = <T extends { field: string; operator: "BELOW" | "ABOVE" | "CHANGES" | "CONTAINS"; value: string | null }>(alert: T) => ({ ...alert, label: describeAlert(alert), last_state: undefined });

export const listAlerts = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const schedulerId = req.query.schedulerId === undefined ? undefined : Number(req.query.schedulerId);
    const alerts = await prisma.schedulerAlert.findMany({
      where: { userId: req.user.id, ...(Number.isInteger(schedulerId) && { schedulerId }) },
      include: { scheduler: { select: { id: true, title: true } } },
      orderBy: { created_at: "asc" },
    });
    res.json(alerts.map(withLabel));
  } catch (error) {
    next(error);
  }
};

export const createAlert = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const schedulerId = Number(req.body?.schedulerId);
    const scheduler = Number.isInteger(schedulerId) ? await prisma.scrapingScheduler.findUnique({ where: { id: schedulerId }, select: { id: true } }) : null;
    if (!scheduler) throw notFound("Planificateur introuvable");
    const data = parseAlert(req.body ?? {});
    const alert = await prisma.schedulerAlert.create({
      data: { schedulerId, userId: req.user.id, field: data.field!, operator: data.operator!, value: data.value ?? null, email: data.email ?? true },
    });
    res.status(201).json(withLabel(alert));
  } catch (error) {
    next(error);
  }
};

export const updateAlert = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const alert = await ownAlert(req);
    const changes = parseAlert({ operator: alert.operator, value: alert.value, ...req.body }, true);
    // A changed condition starts from scratch (it may fire again for items already matching).
    const reset = changes.field !== alert.field || changes.operator !== alert.operator || changes.value !== alert.value;
    const updated = await prisma.schedulerAlert.update({ where: { id: alert.id }, data: { ...changes, ...(reset && { last_state: Prisma.DbNull }) } });
    res.json(withLabel(updated));
  } catch (error) {
    next(error);
  }
};

export const deleteAlert = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const alert = await ownAlert(req);
    await prisma.schedulerAlert.delete({ where: { id: alert.id } });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};
