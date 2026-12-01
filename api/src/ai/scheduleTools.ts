import { prisma } from "../config/prismaClient";
import { createAiSchedule, deleteAiSchedule } from "../services/aiScheduleService";
import { count, label, positiveInt, requirePermission, ToolError, type Tool } from "./toolKit";

// Scheduled runs of the assistant itself ("chaque lundi, fais-moi un résumé de mes veilles").

const asToolError = (error: unknown): never => {
  throw new ToolError(error instanceof Error ? error.message : String(error));
};

export const scheduleTools: Record<string, Tool> = {
  list_ai_schedules: {
    definition: {
      name: "list_ai_schedules",
      description: "Liste les tâches planifiées de l’assistant pour l’utilisateur (titre, consigne, cron, prochaine exécution).",
      parameters: { type: "object", properties: {} },
    },
    run: async (_args, ctx) => {
      requirePermission(ctx, "useAiChatBot");
      const schedules = await prisma.aiSchedule.findMany({
        where: { userId: ctx.userId },
        select: { id: true, title: true, prompt: true, cron: true, active: true, email: true, last_run_at: true, next_run_at: true, last_error: true },
      });
      return { output: schedules, summary: schedules.length > 1 ? `${schedules.length} tâches planifiées listées` : `${count(schedules.length, "tâche planifiée")} listée` };
    },
  },

  create_ai_schedule: {
    definition: {
      name: "create_ai_schedule",
      description:
        "Planifie une consigne que l’assistant exécutera seul, comme l’utilisateur et avec ses permissions, selon un cron (5 champs, ex. « 0 8 * * 1 » = chaque lundi à 8 h), " +
        "dans une conversation dédiée ; l’utilisateur est prévenu par notification (et par e-mail si email=true) quand la réponse est prête. " +
        "Écris la consigne pour qu’elle se suffise à elle-même (elle sera lue sans le contexte de cette conversation).",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Nom court, ex. « Résumé hebdo des veilles »" },
          prompt: { type: "string", description: "Consigne complète à exécuter à chaque fois" },
          cron: { type: "string" },
          email: { type: "boolean", description: "Envoyer aussi la réponse par e-mail (par défaut oui)" },
        },
        required: ["title", "prompt", "cron"],
      },
    },
    run: async ({ title, prompt, cron, email }, ctx) => {
      requirePermission(ctx, "useAiChatBot");
      const schedule = await createAiSchedule(ctx.userId, { title, prompt, cron, email }).catch(asToolError);
      return { output: { id: schedule?.id, next_run_at: schedule?.next_run_at }, summary: `Tâche planifiée créée : ${label(String(title))} (${cron})` };
    },
  },

  delete_ai_schedule: {
    definition: {
      name: "delete_ai_schedule",
      description: "Supprime une tâche planifiée de l’assistant (list_ai_schedules donne les id). Sa conversation est conservée.",
      parameters: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
    },
    run: async ({ id }, ctx) => {
      requirePermission(ctx, "useAiChatBot");
      const schedule = await deleteAiSchedule(ctx.userId, positiveInt(id, "tâche planifiée")).catch(asToolError);
      return { output: { ok: true }, summary: `Tâche planifiée supprimée : ${label(schedule.title)}` };
    },
  },
};
