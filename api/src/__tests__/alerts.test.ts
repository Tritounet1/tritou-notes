import { beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../config/mailClient", () => ({ sendEmail: mail.send }));
vi.mock("../config/queue", () => ({ scrapeQueue: {}, appQueue: { add: vi.fn() } }));
import * as alerts from "../controllers/alertController";
import * as notifications from "../controllers/notificationController";
import { checkAlert, evaluateAlerts, parseAlert } from "../services/alertService";
import { notificationEmail } from "../services/notificationService";
import { runTool } from "../ai/tools";

const item = (title: string, price: unknown, url = "https://shop.example/a") => ({ title, price, _url: url });

beforeEach(() => {
  resetDatabase();
  mail.send.mockReset().mockResolvedValue(undefined);
});

describe("checkAlert", () => {
  it("fires when an item goes below the threshold, once", () => {
    const alert = { field: "price", operator: "BELOW" as const, value: "50" };
    const first = checkAlert(alert, [item("Lampe", "59,90 €"), item("Bougie", "12 €")], {});
    expect(first.hits.map((hit) => hit.item.title)).toEqual(["Bougie"]);
    const second = checkAlert(alert, [item("Lampe", "45,00 €"), item("Bougie", "12 €")], first.state);
    expect(second.hits.map((hit) => [hit.item.title, hit.value])).toEqual([["Lampe", "45,00 €"]]);
    expect(checkAlert(alert, [item("Lampe", "44 €"), item("Bougie", "12 €")], second.state).hits).toEqual([]);
  });
  it("fires again after the value went back above, and ignores missing values", () => {
    const alert = { field: "price", operator: "ABOVE" as const, value: "100" };
    const a = checkAlert(alert, [item("A", 120)], {});
    const b = checkAlert(alert, [item("A", 80)], a.state);
    expect(checkAlert(alert, [item("A", 130)], b.state).hits).toHaveLength(1);
    expect(checkAlert(alert, [item("A", "épuisé")], {}).hits).toEqual([]);
  });
  it("reports changes with the previous value, never on the first run", () => {
    const alert = { field: "stock", operator: "CHANGES" as const, value: null };
    const first = checkAlert(alert, [{ title: "A", stock: "En stock", _url: "u" }], {});
    expect(first.hits).toEqual([]);
    expect(checkAlert(alert, [{ title: "A", stock: "Rupture", _url: "u" }], first.state).hits).toMatchObject([{ value: "Rupture", before: "En stock" }]);
  });
  it("matches text case-insensitively", () => {
    const alert = { field: "title", operator: "CONTAINS" as const, value: "promo" };
    expect(checkAlert(alert, [item("Grosse PROMO", 1)], {}).hits).toHaveLength(1);
  });
});

describe("parseAlert", () => {
  it("validates the condition", () => {
    expect(parseAlert({ field: " price ", operator: "BELOW", value: "49,90" })).toEqual({ field: "price", operator: "BELOW", value: "49,90" });
    expect(() => parseAlert({ field: "price", operator: "BELOW", value: "pas cher" })).toThrow("nombre");
    expect(() => parseAlert({ field: "price", operator: "EQUALS", value: "1" })).toThrow("Condition");
    expect(() => parseAlert({ field: "", operator: "CHANGES" })).toThrow("Champ");
    expect(parseAlert({ field: "stock", operator: "CHANGES" })).toEqual({ field: "stock", operator: "CHANGES", value: null });
  });
});

describe("evaluateAlerts", () => {
  it("notifies the owner in the app and by email, and keeps the state for the next run", async () => {
    db.schedulerAlert.findMany.mockResolvedValue([{ id: 1, userId: 7, schedulerId: 3, field: "price", operator: "BELOW", value: "50", email: true, last_state: null }]);
    db.scrapingScheduler.findUnique.mockResolvedValue({
      id: 3, title: "Veille", status: "ACTIVATE", last_run_at: null, display: null,
      InstanceScrapes: [{ id: 9, url: "https://shop.example/", status: "FINISHED", last_update: new Date(), response: { url: "https://shop.example/", 0: { title: "Lampe", price: "39 €" } }, scraper: null }],
    });
    db.user.findUnique.mockResolvedValue({ email: "me@example.com" });
    expect(await evaluateAlerts(3)).toBe(1);
    expect(db.notification.create).toHaveBeenCalledWith({ data: { userId: 7, title: "Veille : price passe sous 50", body: "Lampe : 39 €", link: "/scraping-scheduler/3" } });
    expect(mail.send).toHaveBeenCalledWith("me@example.com", "Veille : price passe sous 50", expect.stringContaining("Lampe : 39 €"));
    expect(db.schedulerAlert.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { last_state: { "https://shop.example/#Lampe": true }, last_triggered_at: expect.any(Date) } });
  });
  it("does nothing for a scheduler without alerts", async () => {
    db.schedulerAlert.findMany.mockResolvedValue([]);
    expect(await evaluateAlerts(3)).toBe(0);
    expect(db.scrapingScheduler.findUnique).not.toHaveBeenCalled();
  });
});

describe("notification email", () => {
  it("escapes scraped text and links to the app", () => {
    const html = notificationEmail({ title: "<b>Prix</b>", body: "<script>x</script>", link: "/scraping-scheduler/3" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;b&gt;Prix&lt;/b&gt;");
    expect(html).toContain("/scraping-scheduler/3");
  });
});

describe("alert and notification routes", () => {
  it("creates an alert for the current user on an existing scheduler", async () => {
    db.scrapingScheduler.findUnique.mockResolvedValue({ id: 3 });
    db.schedulerAlert.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 1, ...data }));
    const ctx = await call(alerts.createAlert, { schedulerId: 3, field: "price", operator: "BELOW", value: "50" });
    expect(db.schedulerAlert.create).toHaveBeenCalledWith({ data: { schedulerId: 3, userId: 7, field: "price", operator: "BELOW", value: "50", email: true } });
    expect(ctx.json.mock.calls[0][0].label).toBe("price passe sous 50");
  });
  it("only touches the user's own alerts", async () => {
    db.schedulerAlert.findFirst.mockResolvedValue(null);
    expect((await call(alerts.deleteAlert)).next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect(db.schedulerAlert.findFirst).toHaveBeenCalledWith({ where: { id: 12, userId: 7 } });
  });
  it("lists and marks the user's notifications", async () => {
    db.notification.count.mockResolvedValue(2);
    expect((await call(notifications.listNotifications)).json.mock.calls[0][0]).toMatchObject({ unread: 2 });
    await call(notifications.markRead, {}, { params: {} });
    expect(db.notification.updateMany).toHaveBeenCalledWith({ where: { userId: 7, read_at: null }, data: { read_at: expect.any(Date) } });
    await call(notifications.markRead);
    expect(db.notification.updateMany).toHaveBeenLastCalledWith({ where: { userId: 7, read_at: null, id: 12 }, data: { read_at: expect.any(Date) } });
  });
});

describe("alert tools", () => {
  const ctx = () => ({ userId: 7, isAdmin: true, permissions: null, changed: new Set<number>() });
  it("creates an alert from the assistant and rejects invalid ones", async () => {
    db.scrapingScheduler.findUnique.mockResolvedValue({ id: 3, title: "Veille" });
    db.schedulerAlert.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 1, ...data }));
    expect(await runTool("create_alert", JSON.stringify({ schedulerId: 3, field: "price", operator: "BELOW", value: "50" }), ctx())).toMatchObject({ ok: true, summary: "Alerte créée sur « Veille » : price passe sous 50" });
    expect(await runTool("create_alert", JSON.stringify({ schedulerId: 3, field: "price", operator: "BELOW" }), ctx())).toMatchObject({ ok: false, summary: expect.stringContaining("valeur") });
  });
});

describe("repeated failures", () => {
  it("notifies administrators and alert owners once each, by email too", async () => {
    const { notifyFailures } = await import("../jobs/appWorker");
    db.scrapingScheduler.findUnique.mockResolvedValue({ title: "Veille" });
    db.user.findMany.mockResolvedValue([{ id: 1 }, { id: 7 }]);
    db.schedulerAlert.findMany.mockResolvedValue([{ userId: 7 }, { userId: 9 }]);
    db.user.findUnique.mockResolvedValue({ email: "x@example.com" });
    await notifyFailures(3, [{ id: 12, url: "https://a.example/", error: "Timeout" }]);
    expect(db.notification.create.mock.calls.map(([args]) => args.data.userId)).toEqual([1, 7, 9]);
    expect(db.notification.create).toHaveBeenCalledWith({ data: { userId: 1, title: "« Veille » : 1 URL échoue depuis 3 exécutions", body: "https://a.example/ : Timeout", link: "/scraping-scheduler/3" } });
    expect(mail.send).toHaveBeenCalledTimes(3);
  });
});
