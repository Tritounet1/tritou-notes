import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDatabase } from "./helpers/database";
import { call } from "./helpers/http";
vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
vi.mock("../utils/utils", () => ({ encrypt: (value: string) => `enc:${value}`, decrypt: (value: string) => value.replace(/^enc:/, "") }));
const guard = vi.hoisted(() => ({ isAllowedRequest: vi.fn() }));
vi.mock("../scraping/networkGuard", () => guard);
import * as channels from "../controllers/channelController";
import { deliverToChannels, parseChannelConfig, sendToChannel } from "../services/channelService";

const fetchMock = vi.fn();
beforeEach(() => {
  resetDatabase();
  guard.isAllowedRequest.mockReset().mockResolvedValue(true);
  fetchMock.mockReset().mockResolvedValue(new Response("ok", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const sent = () => ({ url: fetchMock.mock.calls[0][0] as string, init: fetchMock.mock.calls[0][1] as RequestInit, body: JSON.parse(fetchMock.mock.calls[0][1].body as string) });

describe("notification channels", () => {
  it("validates each type's settings", () => {
    expect(parseChannelConfig("TELEGRAM", { botToken: "123456:ABCdefGHIjklMNOpqrSTUvwx", chatId: "-1001234" })).toEqual({ botToken: "123456:ABCdefGHIjklMNOpqrSTUvwx", chatId: "-1001234" });
    expect(() => parseChannelConfig("TELEGRAM", { botToken: "nope", chatId: "1" })).toThrow("Telegram");
    expect(() => parseChannelConfig("DISCORD", { url: "https://evil.example/api/webhooks/1" })).toThrow("Discord");
    expect(() => parseChannelConfig("WEBHOOK", { url: "http://hooks.example/x" })).toThrow("https");
  });

  it("formats messages for Telegram, Discord and signed webhooks", async () => {
    const message = { kind: "alert" as const, title: "Prix en baisse", body: "Lampe : 89 €", link: "/scraping-scheduler/1" };
    await sendToChannel("TELEGRAM", { botToken: "1:abc", chatId: "42" }, message);
    expect(sent().url).toBe("https://api.telegram.org/bot1:abc/sendMessage");
    expect(sent().body).toMatchObject({ chat_id: "42", text: expect.stringContaining("Prix en baisse\n\nLampe : 89 €\n\nhttp") });

    fetchMock.mockClear();
    await sendToChannel("DISCORD", { url: "https://discord.com/api/webhooks/1/x" }, message);
    expect(sent().body.embeds[0]).toMatchObject({ title: "Prix en baisse", description: "Lampe : 89 €" });

    fetchMock.mockClear();
    await sendToChannel("WEBHOOK", { url: "https://hooks.example/x", secret: "s3cret" }, message);
    const { init, body } = sent();
    expect(body).toMatchObject({ event: "alert", title: "Prix en baisse" });
    expect((init.headers as Record<string, string>)["X-Tritou-Signature"]).toBe(`sha256=${createHmac("sha256", "s3cret").update(init.body as string).digest("hex")}`);
    expect(init.redirect).toBe("manual");
  });

  it("never calls private addresses", async () => {
    guard.isAllowedRequest.mockResolvedValue(false);
    await expect(sendToChannel("WEBHOOK", { url: "https://10.0.0.1/x" }, { kind: "alert", title: "x" })).rejects.toThrow("non autorisée");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("delivers to the subscribed channels and keeps the last error", async () => {
    db.notificationChannel.findMany.mockResolvedValue([{ id: 1, type: "WEBHOOK", config: `enc:${JSON.stringify({ url: "https://hooks.example/x" })}`, last_error: null }]);
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    await deliverToChannels(7, { kind: "reminder", title: "Rappel" });
    expect(db.notificationChannel.findMany).toHaveBeenCalledWith({ where: { userId: 7, active: true, events: { has: "reminder" } } });
    expect(db.notificationChannel.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { last_error: "Réponse 500 boom" } });
  });

  it("stores the settings encrypted and never returns them", async () => {
    db.notificationChannel.count.mockResolvedValue(0);
    db.notificationChannel.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 3, created_at: new Date(), active: true, last_error: null, ...data }));
    const { json } = await call(channels.createChannel, { type: "TELEGRAM", name: "Mon tél", config: { botToken: "123456:ABCdefGHIjklMNOpqrSTUvwx", chatId: "42" }, events: ["alert", "bogus"] });
    expect(db.notificationChannel.create.mock.calls[0][0].data.config).toMatch(/^enc:/);
    const shown = json.mock.calls[0][0];
    expect(shown).toMatchObject({ name: "Mon tél", target: "Discussion 42", events: ["alert"] });
    expect(JSON.stringify(shown)).not.toContain("ABCdef");
  });
});
