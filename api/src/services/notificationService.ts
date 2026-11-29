import { sendEmail } from "../config/mailClient";
import { prisma } from "../config/prismaClient";
import config from "../config/config";
import { deliverToChannels, type NotificationKind } from "./channelService";

// In-app notifications, optionally sent by email too (when SMTP is set in Paramètres).

export interface NotificationInput {
  title: string;
  body?: string;
  /** In-app path, opened from the notification (and linked from the email). */
  link?: string | null;
  email?: boolean;
  /** Kind of notification: also sent to the user's Telegram / Discord / webhook channels of this kind. */
  kind?: NotificationKind;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const notificationEmail = (input: NotificationInput) => {
  const link = input.link ? `${config.frontendUrl.replace(/\/$/, "")}${input.link}` : null;
  const lines = (input.body ?? "").split("\n").filter(Boolean).map((line) => `<p style="margin:0 0 6px">${escapeHtml(line)}</p>`).join("");
  return `<div style="font-family:system-ui,sans-serif;color:#1c1b19;max-width:560px">
<h2 style="font-size:18px;margin:0 0 12px">${escapeHtml(input.title)}</h2>
${lines}
${link ? `<p style="margin-top:16px"><a href="${escapeHtml(link)}" style="color:#3a2bd9">Ouvrir dans Tritou Notes</a></p>` : ""}
</div>`;
};

/** Stores a notification for `userId` and emails it when asked (email failures are only logged). */
export const notify = async (userId: number, input: NotificationInput) => {
  const notification = await prisma.notification.create({
    data: { userId, title: input.title.slice(0, 200), body: (input.body ?? "").slice(0, 4000), link: input.link ?? null },
  });
  if (input.email) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (user?.email) {
      await sendEmail(user.email, input.title, notificationEmail(input)).catch((error) =>
        console.error(`Could not email notification ${notification.id}:`, error instanceof Error ? error.message : error),
      );
    }
  }
  // Channels are sent in the background (a slow webhook never delays the caller).
  if (input.kind) void deliverToChannels(userId, { kind: input.kind, title: input.title, body: input.body, link: input.link }).catch(() => undefined);
  return notification;
};
