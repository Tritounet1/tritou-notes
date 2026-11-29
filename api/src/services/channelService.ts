import { createHmac } from "node:crypto";
import config from "../config/config";
import { prisma } from "../config/prismaClient";
import type { ChannelType } from "../generated/prisma/client";
import { isAllowedRequest } from "../scraping/networkGuard";
import { httpError, notFound } from "../utils/httpError";
import { decrypt, encrypt } from "../utils/utils";

// Telegram, Discord and webhook channels: a copy of the user's notifications, by kind.

export const NOTIFICATION_KINDS = ["alert", "failure", "reminder", "mention", "assistant"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

const TIMEOUT_MS = 8000;

interface ChannelConfig {
  botToken?: string;
  chatId?: string;
  url?: string;
  secret?: string;
}

export interface ChannelMessage {
  title: string;
  body?: string;
  link?: string | null;
  kind: NotificationKind;
}

/** Validated config of a channel type (throws a 400 otherwise). */
export const parseChannelConfig = (type: ChannelType, input: unknown): ChannelConfig => {
  const value = (input ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof value[key] === "string" ? (value[key] as string).trim() : "");
  if (type === "TELEGRAM") {
    const [botToken, chatId] = [text("botToken"), text("chatId")];
    if (!/^\d+:[\w-]{20,}$/.test(botToken)) throw httpError("Jeton du bot Telegram invalide (format 123456:ABC…, donné par @BotFather).");
    if (!/^-?\d+$|^@\w{4,}$/.test(chatId)) throw httpError("Identifiant de discussion Telegram invalide (un nombre, ou @canal).");
    return { botToken, chatId };
  }
  const url = text("url");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw httpError("Adresse invalide.");
  }
  if (parsed.protocol !== "https:") throw httpError("L’adresse doit commencer par https://.");
  if (type === "DISCORD" && !/^(discord|discordapp)\.com$/.test(parsed.hostname)) throw httpError("Adresse de webhook Discord invalide (https://discord.com/api/webhooks/…).");
  return { url: parsed.toString(), ...(type === "WEBHOOK" && text("secret") && { secret: text("secret") }) };
};

export const parseEvents = (input: unknown): NotificationKind[] => {
  const events = Array.isArray(input) ? input.filter((event): event is NotificationKind => (NOTIFICATION_KINDS as readonly string[]).includes(event)) : [...NOTIFICATION_KINDS];
  return [...new Set(events)];
};

const absoluteLink = (link?: string | null) => (link ? `${config.frontendUrl.replace(/\/$/, "")}${link}` : null);

const post = async (url: string, body: unknown, headers: Record<string, string> = {}) => {
  // The server only calls public addresses (no internal service through a webhook).
  if (!(await isAllowedRequest(url, new Map()))) throw new Error("Adresse introuvable ou non autorisée (réseau privé ou local).");
  const payload = JSON.stringify(body);
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: payload,
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Réponse ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`.trim());
};

/** Sends one message to a channel (throws on failure). */
export const sendToChannel = async (type: ChannelType, channelConfig: ChannelConfig, message: ChannelMessage) => {
  const link = absoluteLink(message.link);
  const text = [message.title, message.body, link].filter(Boolean).join("\n\n").slice(0, 3800);
  if (type === "TELEGRAM") {
    await post(`https://api.telegram.org/bot${channelConfig.botToken}/sendMessage`, { chat_id: channelConfig.chatId, text, disable_web_page_preview: true });
  } else if (type === "DISCORD") {
    await post(channelConfig.url!, {
      username: "Tritou Notes",
      embeds: [{ title: message.title.slice(0, 250), description: (message.body ?? "").slice(0, 3500) || undefined, url: link ?? undefined, color: 0x4b3bf5 }],
    });
  } else {
    const body = { event: message.kind, title: message.title, body: message.body ?? "", link, sent_at: new Date().toISOString() };
    // Signed like GitHub webhooks: HMAC-SHA256 of the body with the channel's secret.
    const signature: Record<string, string> = channelConfig.secret ? { "X-Tritou-Signature": `sha256=${createHmac("sha256", channelConfig.secret).update(JSON.stringify(body)).digest("hex")}` } : {};
    await post(channelConfig.url!, body, signature);
  }
};

const readConfig = (stored: string): ChannelConfig => {
  try {
    return JSON.parse(decrypt(stored));
  } catch {
    return {};
  }
};

/** Copies a notification to the user's active channels subscribed to its kind (errors are kept, never thrown). */
export const deliverToChannels = async (userId: number, message: ChannelMessage) => {
  const channels = await prisma.notificationChannel.findMany({ where: { userId, active: true, events: { has: message.kind } } });
  await Promise.all(
    channels.map(async (channel) => {
      try {
        await sendToChannel(channel.type, readConfig(channel.config), message);
        if (channel.last_error) await prisma.notificationChannel.update({ where: { id: channel.id }, data: { last_error: null } });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.error(`Channel ${channel.id} failed:`, reason);
        await prisma.notificationChannel.update({ where: { id: channel.id }, data: { last_error: reason.slice(0, 300) } }).catch(() => undefined);
      }
    }),
  );
};

/** A channel as shown to its owner: the config without its secrets. */
export const publicChannel = (channel: { id: number; type: ChannelType; name: string; config: string; events: string[]; active: boolean; last_error: string | null; created_at: Date }) => {
  const stored = readConfig(channel.config);
  const target =
    channel.type === "TELEGRAM" ? `Discussion ${stored.chatId ?? "?"}` : stored.url ? `${new URL(stored.url).host}${stored.secret ? " · signé" : ""}` : "";
  return { id: channel.id, type: channel.type, name: channel.name, target, events: channel.events, active: channel.active, last_error: channel.last_error, created_at: channel.created_at };
};

export const findOwnChannel = async (id: number, userId: number) => {
  const channel = await prisma.notificationChannel.findFirst({ where: { id, userId } });
  if (!channel) throw notFound("Canal introuvable");
  return channel;
};

export const storeConfig = (channelConfig: ChannelConfig) => encrypt(JSON.stringify(channelConfig));
export { readConfig };
