import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const mocks = vi.hoisted(() => ({ upsert: vi.fn(), remove: vi.fn(), add: vi.fn(), runTurn: vi.fn(), config: vi.fn(), send: vi.fn() }));
vi.mock("../config/queue", () => ({ scrapeQueue: {}, appQueue: { upsertJobScheduler: mocks.upsert, removeJobScheduler: mocks.remove, add: mocks.add } }));
vi.mock("../ai/agent", () => ({ runTurn: mocks.runTurn }));
vi.mock("../ai/openrouter", () => ({ getAiConfig: mocks.config }));
vi.mock("../config/mailClient", () => ({ sendEmail: mocks.send }));
import * as controller from "../controllers/aiScheduleController";
import { createAiSchedule, deleteAiSchedule, parseAiSchedule, resyncAiSchedules, runAiSchedule, runAiScheduleNow } from "../services/aiScheduleService";
import { scheduleTools } from "../ai/scheduleTools";

beforeEach(() => {
  resetDatabase();
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.config.mockResolvedValue({ apiKey: "k", textModel: "m", imageModel: null });
  mocks.runTurn.mockResolvedValue({ tokensIn: 10, tokensOut: 5, cost: 0.001 });
  mocks.send.mockResolvedValue(undefined);
});

describe("scheduled assistant runs", () => {
  it("validates title, prompt and cron", () => {
    expect(parseAiSchedule({ title: " Hebdo ", prompt: " Résume ", cron: "0 8 * * 1" })).toEqual({ title: "Hebdo", prompt: "Résume", cron: "0 8 * * 1" });
    expect(() => parseAiSchedule({ title: "x", prompt: "y", cron: "tous les jours" })).toThrow("cron");
    expect(() => parseAiSchedule({ title: "", prompt: "y", cron: "0 8 * * 1" })).toThrow("Titre");
  });

  it("creates a schedule with its job, and removes the job when deactivated", async () => {
    db.aiSchedule.create.mockResolvedValue({ id: 4, cron: "0 8 * * 1", active: true });
    const ctx = await call(controller.postAiSchedule, { title: "Hebdo", prompt: "Résume mes veilles", cron: "0 8 * * 1" });
    expect(db.aiSchedule.create).toHaveBeenCalledWith({ data: { userId: 7, title: "Hebdo", prompt: "Résume mes veilles", cron: "0 8 * * 1", active: true, email: true } });
    expect(mocks.upsert).toHaveBeenCalledWith("ai-schedule-4", { pattern: "0 8 * * 1", tz: "UTC" }, { name: "ai-schedule", data: { aiScheduleId: 4 } });
    expect(ctx.status).toHaveBeenCalledWith(201);

    db.aiSchedule.findFirst.mockResolvedValue({ id: 4, userId: 7 });
    db.aiSchedule.update.mockResolvedValue({ id: 4, cron: "0 8 * * 1", active: false });
    await call(controller.patchAiSchedule, { active: false }, { params: { id: "4" } });
    expect(mocks.remove).toHaveBeenCalledWith("ai-schedule-4");
    expect(db.aiSchedule.update).toHaveBeenLastCalledWith({ where: { id: 4 }, data: { next_run_at: null } });
  });

  it("only touches the user's own schedules", async () => {
    db.aiSchedule.findFirst.mockResolvedValue(null);
    expect((await call(controller.removeAiSchedule, {}, { params: { id: "4" } })).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect(db.aiSchedule.findFirst).toHaveBeenCalledWith({ where: { id: 4, userId: 7 } });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("runs the prompt as its user in its conversation, then notifies with the answer", async () => {
    db.aiSchedule.findUnique.mockResolvedValue({ id: 4, userId: 7, title: "Hebdo", prompt: "Résume", cron: "0 8 * * 1", active: true, email: true, conversationId: null });
    db.user.findUnique.mockResolvedValue({ role: "USER", email: "u@example.com" });
    db.userPermissions.findUnique.mockResolvedValue({ useAiChatBot: true });
    db.conversation.create.mockResolvedValue({ id: 30 });
    db.aiUsageMonth.upsert.mockRejectedValue(new Error("db"));
    db.aiMessage.findMany.mockResolvedValue([{ data: { role: "assistant", content: null } }, { data: { role: "assistant", content: "Tout va bien." } }]);
    expect(await runAiSchedule(4)).toBe("done");
    expect(db.conversation.create).toHaveBeenCalledWith({ data: { title: "Hebdo", authorId: 7 } });
    expect(mocks.runTurn.mock.calls[0][0]).toMatchObject({ conversationId: 30, ctx: { userId: 7, isAdmin: false }, userMessage: { role: "user", content: expect.stringContaining("Résume") } });
    expect(db.notification.create).toHaveBeenCalledWith({ data: { userId: 7, title: "« Hebdo » est prête", body: "Tout va bien.", link: "/assistant?c=30" } });
    expect(mocks.send).toHaveBeenCalledOnce();
  });

  it("reports a run the user may no longer do", async () => {
    db.aiSchedule.findUnique.mockResolvedValue({ id: 4, userId: 7, title: "Hebdo", prompt: "x", cron: "0 8 * * 1", active: true, email: false, conversationId: null });
    db.user.findUnique.mockResolvedValue({ role: "USER" });
    db.userPermissions.findUnique.mockResolvedValue({ useAiChatBot: false });
    expect(await runAiSchedule(4)).toBe("failed");
    expect(mocks.runTurn).not.toHaveBeenCalled();
    expect(db.aiSchedule.update).toHaveBeenCalledWith({ where: { id: 4 }, data: expect.objectContaining({ last_error: "Vous n’avez plus accès à l’assistant." }) });
  });

  it("lets the assistant plan a run", async () => {
    db.aiSchedule.create.mockResolvedValue({ id: 5, cron: "0 9 * * *", active: true });
    db.aiSchedule.findUnique.mockResolvedValue({ id: 5, next_run_at: new Date("2026-12-01T09:00:00Z") });
    const ctx = { userId: 7, isAdmin: true, permissions: null, changed: new Set<number>() };
    expect(await scheduleTools.create_ai_schedule.run({ title: "Météo", prompt: "Donne la météo", cron: "0 9 * * *" }, ctx)).toMatchObject({ summary: "Tâche planifiée créée : « Météo » (0 9 * * *)" });
    await expect(scheduleTools.create_ai_schedule.run({ title: "Météo", prompt: "x", cron: "nope" }, ctx)).rejects.toThrow("cron");
  });

  it("rejects a missing prompt or cron, and reads the flags", () => {
    expect(() => parseAiSchedule({ title: "x", prompt: " ", cron: "0 8 * * 1" })).toThrow("Consigne");
    expect(() => parseAiSchedule({ title: "x", prompt: "y" })).toThrow("Fréquence");
    expect(parseAiSchedule({ active: 0, email: 1 }, true)).toEqual({ active: false, email: true });
  });

  it("gives every active schedule its job back, even when one fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.aiSchedule.findMany.mockResolvedValue([{ id: 1, cron: "0 8 * * 1", active: true }, { id: 2, cron: "0 9 * * 1", active: true }]);
    mocks.upsert.mockRejectedValueOnce(new Error("redis")).mockResolvedValueOnce(undefined);
    expect(await resyncAiSchedules()).toBe(2);
    expect(mocks.upsert).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("deletes a schedule whose job could not be planned", async () => {
    db.aiSchedule.create.mockResolvedValue({ id: 6, cron: "0 8 * * 1", active: true });
    mocks.upsert.mockRejectedValue(new Error("redis down"));
    db.aiSchedule.delete.mockRejectedValue(new Error("db down"));
    await expect(createAiSchedule(7, { title: "a", prompt: "b", cron: "0 8 * * 1" })).rejects.toThrow("redis down");
    expect(db.aiSchedule.delete).toHaveBeenCalledWith({ where: { id: 6 } });
  });

  it("deletes a schedule and its job, and runs one on demand", async () => {
    db.aiSchedule.findFirst.mockResolvedValue({ id: 4, userId: 7, title: "Hebdo" });
    expect(await deleteAiSchedule(7, 4)).toMatchObject({ title: "Hebdo" });
    expect(mocks.remove).toHaveBeenCalledWith("ai-schedule-4");
    expect(db.aiSchedule.delete).toHaveBeenCalledWith({ where: { id: 4 } });
    await runAiScheduleNow(7, 4);
    expect(mocks.add).toHaveBeenCalledWith("ai-schedule", { aiScheduleId: 4 });
  });

  it("skips a run whose schedule or user is gone", async () => {
    db.aiSchedule.findUnique.mockResolvedValue(null);
    expect(await runAiSchedule(4)).toBe("missing");
    db.aiSchedule.findUnique.mockResolvedValue({ id: 4, userId: 7, title: "Hebdo", prompt: "x", cron: "0 8 * * 1", active: true, email: false, conversationId: null });
    db.user.findUnique.mockResolvedValue(null);
    expect(await runAiSchedule(4)).toBe("missing");
  });

  it("reuses its conversation, and reports a failed run", async () => {
    db.aiSchedule.findUnique.mockResolvedValue({ id: 4, userId: 7, title: "Hebdo", prompt: "x", cron: "0 8 * * 1", active: false, email: false, conversationId: 30 });
    db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
    db.conversation.findUnique.mockResolvedValue({ id: 30 });
    db.aiMessage.findMany.mockResolvedValue([]);
    mocks.runTurn.mockResolvedValueOnce(undefined);
    expect(await runAiSchedule(4)).toBe("done");
    expect(db.conversation.create).not.toHaveBeenCalled();
    expect(db.notification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ body: "Réponse disponible dans l’assistant." }) });

    mocks.runTurn.mockRejectedValueOnce(new Error("modèle indisponible"));
    expect(await runAiSchedule(4)).toBe("failed");
    expect(db.aiSchedule.update).toHaveBeenLastCalledWith({ where: { id: 4 }, data: expect.objectContaining({ last_error: "modèle indisponible", next_run_at: null }) });
    mocks.runTurn.mockRejectedValueOnce("boom");
    expect(await runAiSchedule(4)).toBe("failed");
    expect(db.aiSchedule.update).toHaveBeenLastCalledWith({ where: { id: 4 }, data: expect.objectContaining({ last_error: "Erreur inconnue" }) });
  });

  it("lets the assistant list and delete its runs", async () => {
    const ctx = { userId: 7, isAdmin: true, permissions: null, changed: new Set<number>() };
    db.aiSchedule.findMany.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    expect((await scheduleTools.list_ai_schedules.run({}, ctx)).summary).toBe("2 tâches planifiées listées");
    db.aiSchedule.findMany.mockResolvedValue([{ id: 1 }]);
    expect((await scheduleTools.list_ai_schedules.run({}, ctx)).summary).toBe("1 tâche planifiée listée");
    db.aiSchedule.findFirst.mockResolvedValue({ id: 1, userId: 7, title: "Hebdo" });
    expect((await scheduleTools.delete_ai_schedule.run({ id: 1 }, ctx)).summary).toBe("Tâche planifiée supprimée : « Hebdo »");
    db.aiSchedule.findFirst.mockResolvedValue(null);
    await expect(scheduleTools.delete_ai_schedule.run({ id: 1 }, ctx)).rejects.toThrow("introuvable");
  });
});
