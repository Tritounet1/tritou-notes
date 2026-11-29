import { prisma } from "../config/prismaClient";
import type { Usage } from "../ai/openrouter";
import { SCHEDULER_TIMEZONE } from "../utils/cronSchedule";
import { httpError } from "../utils/httpError";
import { notify } from "./notificationService";

// Monthly AI token budgets: each user's usage per month (assistant, AI actions, scheduled
// runs), the limit (their own, or the workspace's default), alerts at 80 % and 100 %.

/** "2026-11" in the workspace time zone. */
export const monthOf = (date = new Date(), timeZone = SCHEDULER_TIMEZONE) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).format(date).slice(0, 7);

const limitOf = async (userId: number) => {
  const [user, settings] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { aiMonthlyTokens: true } }),
    prisma.settings.findFirst({ select: { aiMonthlyTokens: true } }),
  ]);
  return user?.aiMonthlyTokens ?? settings?.aiMonthlyTokens ?? null;
};

/** This month's usage and limit of a user (limit null: unlimited). */
export const budgetOf = async (userId: number) => {
  const month = monthOf();
  const [usage, limit] = await Promise.all([prisma.aiUsageMonth.findUnique({ where: { userId_month: { userId, month } } }), limitOf(userId)]);
  const used = (usage?.tokens_in ?? 0) + (usage?.tokens_out ?? 0);
  return { month, used, tokensIn: usage?.tokens_in ?? 0, tokensOut: usage?.tokens_out ?? 0, cost: usage?.cost ?? 0, limit };
};

/** Refuses an AI request once this month's budget is used up (429). */
export const assertBudget = async (userId: number) => {
  const { used, limit } = await budgetOf(userId);
  if (limit !== null && used >= limit) {
    throw httpError(`Budget mensuel de l’IA atteint (${used.toLocaleString("fr-FR")} / ${limit.toLocaleString("fr-FR")} tokens). Il se renouvelle le 1er du mois ; un administrateur peut l’augmenter.`, 429);
  }
};

/** Adds tokens to this month's usage and sends the 80 % / 100 % alerts once each. */
export const recordUsage = async (userId: number, usage: Usage | null | undefined) => {
  if (!usage || (!usage.tokensIn && !usage.tokensOut)) return;
  const month = monthOf();
  const row = await prisma.aiUsageMonth.upsert({
    where: { userId_month: { userId, month } },
    create: { userId, month, tokens_in: usage.tokensIn, tokens_out: usage.tokensOut, cost: usage.cost },
    update: { tokens_in: { increment: usage.tokensIn }, tokens_out: { increment: usage.tokensOut }, cost: { increment: usage.cost } },
  });
  const limit = await limitOf(userId);
  if (limit === null || limit <= 0) return;
  const used = row.tokens_in + row.tokens_out;
  const level = used >= limit ? 100 : used >= limit * 0.8 ? 80 : 0;
  if (level <= row.alerted) return;
  // Only the request that crosses the threshold sends the alert.
  const claimed = await prisma.aiUsageMonth.updateMany({ where: { userId, month, alerted: { lt: level } }, data: { alerted: level } });
  if (!claimed.count) return;
  await notify(userId, {
    title: level === 100 ? "Budget mensuel de l’IA atteint" : "80 % du budget mensuel de l’IA utilisés",
    body: `${used.toLocaleString("fr-FR")} tokens sur ${limit.toLocaleString("fr-FR")} ce mois-ci.${level === 100 ? " L’assistant est en pause jusqu’au 1er du mois, sauf si un administrateur augmente votre budget." : ""}`,
    link: "/settings",
    email: level === 100,
    kind: "assistant",
  });
};
