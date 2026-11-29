import { getAiConfig } from "../ai/openrouter";
import type { ToolContext } from "../ai/toolKit";
import { prisma } from "../config/prismaClient";
import { appQueue } from "../config/queue";
import { nextCronRun, SCHEDULER_TIMEZONE } from "../utils/cronSchedule";
import { httpError, notFound } from "../utils/httpError";
import { notify } from "./notificationService";
import { assertBudget, recordUsage } from "./aiBudgetService";
import { assertValidCron } from "./schedulerService";

// Scheduled assistant runs: a prompt run on a cron by the API (queue "app"), as its user, in
// the schedule's own conversation. The user is notified with the start of the answer.

const jobKey = (id: number) => `ai-schedule-${id}`;

export interface AiScheduleInput {
  title?: unknown;
  prompt?: unknown;
  cron?: unknown;
  active?: unknown;
  email?: unknown;
}

/** Validated fields of a schedule (`partial`: only the given ones). */
export const parseAiSchedule = (input: AiScheduleInput, partial = false) => {
  const data: { title?: string; prompt?: string; cron?: string; active?: boolean; email?: boolean } = {};
  if (!partial || input.title !== undefined) {
    if (typeof input.title !== "string" || !input.title.trim()) throw httpError("Titre requis.");
    data.title = input.title.trim().slice(0, 120);
  }
  if (!partial || input.prompt !== undefined) {
    if (typeof input.prompt !== "string" || !input.prompt.trim()) throw httpError("Consigne requise.");
    data.prompt = input.prompt.trim().slice(0, 4_000);
  }
  if (!partial || input.cron !== undefined) {
    if (typeof input.cron !== "string" || !input.cron.trim()) throw httpError("Fréquence (cron) requise.");
    assertValidCron(input.cron.trim());
    data.cron = input.cron.trim();
  }
  if (input.active !== undefined) data.active = Boolean(input.active);
  if (input.email !== undefined) data.email = Boolean(input.email);
  return data;
};

/** Keeps the BullMQ job scheduler of a schedule in line with its cron and state. */
export const syncAiSchedule = async (schedule: { id: number; cron: string; active: boolean }) => {
  if (!schedule.active) {
    await appQueue.removeJobScheduler(jobKey(schedule.id));
    await prisma.aiSchedule.update({ where: { id: schedule.id }, data: { next_run_at: null } });
    return;
  }
  await appQueue.upsertJobScheduler(jobKey(schedule.id), { pattern: schedule.cron, tz: SCHEDULER_TIMEZONE }, { name: "ai-schedule", data: { aiScheduleId: schedule.id } });
  await prisma.aiSchedule.update({ where: { id: schedule.id }, data: { next_run_at: nextCronRun(schedule.cron) } });
};

/** At startup: every active schedule gets its job back (a Redis reset loses them). */
export const resyncAiSchedules = async () => {
  const schedules = await prisma.aiSchedule.findMany({ where: { active: true }, select: { id: true, cron: true, active: true } });
  for (const schedule of schedules) await syncAiSchedule(schedule).catch((error) => console.error(`Could not schedule AI schedule ${schedule.id}:`, error));
  return schedules.length;
};

export const createAiSchedule = async (userId: number, input: AiScheduleInput) => {
  const data = parseAiSchedule(input);
  const schedule = await prisma.aiSchedule.create({ data: { userId, title: data.title!, prompt: data.prompt!, cron: data.cron!, active: data.active ?? true, email: data.email ?? true } });
  try {
    await syncAiSchedule(schedule);
  } catch (error) {
    // No schedule without its job.
    await prisma.aiSchedule.delete({ where: { id: schedule.id } }).catch(() => {});
    throw error;
  }
  return prisma.aiSchedule.findUnique({ where: { id: schedule.id } });
};

/** The user's own schedule, or a 404. */
export const ownAiSchedule = async (userId: number, id: number) => {
  const schedule = await prisma.aiSchedule.findFirst({ where: { id, userId } });
  if (!schedule) throw notFound("Tâche planifiée introuvable");
  return schedule;
};

export const updateAiSchedule = async (userId: number, id: number, input: AiScheduleInput) => {
  await ownAiSchedule(userId, id);
  const schedule = await prisma.aiSchedule.update({ where: { id }, data: parseAiSchedule(input, true) });
  await syncAiSchedule(schedule);
  return prisma.aiSchedule.findUnique({ where: { id } });
};

export const deleteAiSchedule = async (userId: number, id: number) => {
  const schedule = await ownAiSchedule(userId, id);
  await appQueue.removeJobScheduler(jobKey(id));
  await prisma.aiSchedule.delete({ where: { id } });
  return schedule;
};

/** Runs a schedule now, outside its cron. */
export const runAiScheduleNow = async (userId: number, id: number) => {
  await ownAiSchedule(userId, id);
  await appQueue.add("ai-schedule", { aiScheduleId: id });
};

/** The assistant's tools act as this user, with their current role and permissions. */
const userContext = async (userId: number): Promise<ToolContext | null> => {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user) return null;
  return { userId, isAdmin: user.role === "ADMIN", permissions: await prisma.userPermissions.findUnique({ where: { userId } }), changed: new Set() };
};

/** One run (job "ai-schedule"): the prompt in the schedule's conversation, then a notification. */
export const runAiSchedule = async (aiScheduleId: number) => {
  const schedule = await prisma.aiSchedule.findUnique({ where: { id: aiScheduleId } });
  if (!schedule) return "missing";
  const fail = async (message: string) => {
    await prisma.aiSchedule.update({ where: { id: schedule.id }, data: { last_run_at: new Date(), last_error: message, next_run_at: schedule.active ? nextCronRun(schedule.cron) : null } });
    await notify(schedule.userId, { title: `« ${schedule.title} » n’a pas pu s’exécuter`, body: message, link: "/assistant", email: schedule.email, kind: "assistant" });
    return "failed";
  };
  const ctx = await userContext(schedule.userId);
  if (!ctx) return "missing";
  if (!ctx.isAdmin && !ctx.permissions?.useAiChatBot) return fail("Vous n’avez plus accès à l’assistant.");
  try {
    await assertBudget(schedule.userId);
    const config = await getAiConfig();
    const existing = schedule.conversationId ? await prisma.conversation.findUnique({ where: { id: schedule.conversationId }, select: { id: true } }) : null;
    const conversation = existing ?? (await prisma.conversation.create({ data: { title: schedule.title, authorId: schedule.userId } }));
    if (!existing) await prisma.aiSchedule.update({ where: { id: schedule.id }, data: { conversationId: conversation.id } });
    const startedAt = new Date();
    // Loaded here: the assistant's tools also manage schedules (import cycle otherwise).
    const { runTurn } = await import("../ai/agent");
    const usage = await runTurn({
      conversationId: conversation.id,
      page: null,
      userMessage: { role: "user", content: `Tâche planifiée « ${schedule.title} » (${startedAt.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}) :\n${schedule.prompt}` },
      attachmentNames: [],
      ctx,
      config,
    });
    await recordUsage(schedule.userId, usage).catch(() => undefined);
    // The answer: the assistant's texts written during this run.
    const replies = await prisma.aiMessage.findMany({ where: { conversationId: conversation.id, role: "assistant", created_at: { gte: startedAt } }, orderBy: { id: "asc" } });
    const answer = replies.map((row) => (row.data as { content?: unknown }).content).filter((content): content is string => typeof content === "string" && Boolean(content)).join("\n\n");
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { updated_at: new Date(), ...(usage && { tokens_in: { increment: usage.tokensIn }, tokens_out: { increment: usage.tokensOut }, cost: { increment: usage.cost } }) },
    });
    await prisma.aiSchedule.update({ where: { id: schedule.id }, data: { last_run_at: new Date(), last_error: null, next_run_at: schedule.active ? nextCronRun(schedule.cron) : null } });
    await notify(schedule.userId, { title: `« ${schedule.title} » est prête`, body: answer.slice(0, 3_500) || "Réponse disponible dans l’assistant.", link: `/assistant?c=${conversation.id}`, email: schedule.email, kind: "assistant" });
    return "done";
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erreur inconnue");
  }
};
