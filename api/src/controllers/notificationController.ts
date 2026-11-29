import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";

// The current user's notifications.

export const listNotifications = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [notifications, unread] = await Promise.all([
      prisma.notification.findMany({ where: { userId: req.user.id }, orderBy: { created_at: "desc" }, take: 50 }),
      prisma.notification.count({ where: { userId: req.user.id, read_at: null } }),
    ]);
    res.json({ notifications, unread });
  } catch (error) {
    next(error);
  }
};

/** Unread count only: polled by the sidebar. */
export const unreadCount = async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ unread: await prisma.notification.count({ where: { userId: req.user.id, read_at: null } }) });
  } catch (error) {
    next(error);
  }
};

export const markRead = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id === undefined ? undefined : parseInt(req.params.id, 10);
    await prisma.notification.updateMany({ where: { userId: req.user.id, read_at: null, ...(id !== undefined && { id }) }, data: { read_at: new Date() } });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};

export const clearNotifications = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await prisma.notification.deleteMany({ where: { userId: req.user.id } });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};
