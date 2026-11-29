import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../config/mailClient", () => ({ sendEmail: vi.fn() }));
import { assertBudget, budgetOf, monthOf, recordUsage } from "../services/aiBudgetService";

beforeEach(() => {
  resetDatabase();
  db.user.findUnique.mockResolvedValue({ aiMonthlyTokens: null });
  db.settings.findFirst.mockResolvedValue({ aiMonthlyTokens: 10_000 });
  db.aiUsageMonth.updateMany.mockResolvedValue({ count: 1 });
});

describe("monthly AI budgets", () => {
  it("counts months in the workspace time zone", () => {
    expect(monthOf(new Date("2026-11-30T23:30:00Z"), "Europe/Paris")).toBe("2026-12");
  });

  it("uses the user's own limit, else the workspace's", async () => {
    db.aiUsageMonth.findUnique.mockResolvedValue({ tokens_in: 3000, tokens_out: 1000, cost: 0.02 });
    expect(await budgetOf(7)).toMatchObject({ used: 4000, limit: 10_000 });
    db.user.findUnique.mockResolvedValue({ aiMonthlyTokens: 2000 });
    expect(await budgetOf(7)).toMatchObject({ used: 4000, limit: 2000 });
    await expect(assertBudget(7)).rejects.toMatchObject({ status: 429 });
    db.user.findUnique.mockResolvedValue({ aiMonthlyTokens: null });
    db.settings.findFirst.mockResolvedValue({ aiMonthlyTokens: null });
    await expect(assertBudget(7)).resolves.toBeUndefined();
  });

  it("adds usage and alerts once at 80 % and once at 100 %", async () => {
    db.aiUsageMonth.upsert.mockResolvedValueOnce({ tokens_in: 7000, tokens_out: 1500, alerted: 0 });
    await recordUsage(7, { tokensIn: 500, tokensOut: 100, cost: 0.001 });
    expect(db.aiUsageMonth.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { tokens_in: { increment: 500 }, tokens_out: { increment: 100 }, cost: { increment: 0.001 } } }));
    expect(db.notification.create.mock.calls[0][0].data.title).toContain("80 %");

    db.aiUsageMonth.upsert.mockResolvedValueOnce({ tokens_in: 7500, tokens_out: 1600, alerted: 80 });
    await recordUsage(7, { tokensIn: 100, tokensOut: 0, cost: 0 });
    expect(db.notification.create).toHaveBeenCalledTimes(1);

    db.aiUsageMonth.upsert.mockResolvedValueOnce({ tokens_in: 9000, tokens_out: 1500, alerted: 80 });
    await recordUsage(7, { tokensIn: 1500, tokensOut: 0, cost: 0 });
    expect(db.notification.create.mock.calls[1][0].data.title).toBe("Budget mensuel de l’IA atteint");
    expect(db.aiUsageMonth.updateMany).toHaveBeenLastCalledWith({ where: { userId: 7, month: monthOf(), alerted: { lt: 100 } }, data: { alerted: 100 } });
  });
});
