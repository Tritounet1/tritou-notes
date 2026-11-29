import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import type { ChannelType } from "../generated/prisma/client";
import { findOwnChannel, parseChannelConfig, parseEvents, publicChannel, readConfig, sendToChannel, storeConfig } from "../services/channelService";
import { httpError } from "../utils/httpError";

// The signed-in user's notification channels (Telegram, Discord, webhook).

const TYPES: ChannelType[] = ["TELEGRAM", "DISCORD", "WEBHOOK"];
const MAX_CHANNELS = 10;

const typeOf = (value: unknown) => {
  if (!TYPES.includes(value as ChannelType)) throw httpError("Type de canal invalide (TELEGRAM, DISCORD ou WEBHOOK).");
  return value as ChannelType;
};
const nameOf = (value: unknown, fallback: string) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : fallback);

export const listChannels = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const channels = await prisma.notificationChannel.findMany({ where: { userId: req.user.id }, orderBy: { created_at: "asc" } });
    res.json(channels.map(publicChannel));
  } catch (error) {
    next(error);
  }
};

export const createChannel = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const type = typeOf(req.body?.type);
    const channelConfig = parseChannelConfig(type, req.body?.config);
    if ((await prisma.notificationChannel.count({ where: { userId: req.user.id } })) >= MAX_CHANNELS) throw httpError(`${MAX_CHANNELS} canaux au plus.`);
    const channel = await prisma.notificationChannel.create({
      data: { userId: req.user.id, type, name: nameOf(req.body?.name, type === "TELEGRAM" ? "Telegram" : type === "DISCORD" ? "Discord" : "Webhook"), config: storeConfig(channelConfig), events: parseEvents(req.body?.events) },
    });
    res.status(201).json(publicChannel(channel));
  } catch (error) {
    next(error);
  }
};

export const updateChannel = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const channel = await findOwnChannel(parseInt(req.params.id, 10), req.user.id);
    const updated = await prisma.notificationChannel.update({
      where: { id: channel.id },
      data: {
        ...(req.body?.name !== undefined && { name: nameOf(req.body.name, channel.name) }),
        ...(req.body?.events !== undefined && { events: parseEvents(req.body.events) }),
        ...(typeof req.body?.active === "boolean" && { active: req.body.active }),
        ...(req.body?.config !== undefined && { config: storeConfig(parseChannelConfig(channel.type, req.body.config)), last_error: null }),
      },
    });
    res.json(publicChannel(updated));
  } catch (error) {
    next(error);
  }
};

export const deleteChannel = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const channel = await findOwnChannel(parseInt(req.params.id, 10), req.user.id);
    await prisma.notificationChannel.delete({ where: { id: channel.id } });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};

/** Sends a test message; the error is returned (and kept) when it fails. */
export const testChannel = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const channel = await findOwnChannel(parseInt(req.params.id, 10), req.user.id);
    try {
      await sendToChannel(channel.type, readConfig(channel.config), { kind: "alert", title: "Test de Tritou Notes", body: `Ce canal (« ${channel.name} ») recevra vos notifications.`, link: "/settings?tab=notifications" });
      await prisma.notificationChannel.update({ where: { id: channel.id }, data: { last_error: null } });
      res.json({ ok: true });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await prisma.notificationChannel.update({ where: { id: channel.id }, data: { last_error: reason.slice(0, 300) } });
      res.status(502).json({ ok: false, message: `Échec de l’envoi : ${reason}` });
    }
  } catch (error) {
    next(error);
  }
};
