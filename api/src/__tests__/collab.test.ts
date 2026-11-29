import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { db, resetDatabase } from "./helpers/database";

vi.mock("../config/prismaClient", async () => ({ prisma: (await import("./helpers/database")).db }));
const auth = vi.hoisted(() => ({ userFromToken: vi.fn() }));
vi.mock("../middlewares/authMiddleware", () => auth);
const revision = vi.hoisted(() => ({ reviseDocument: vi.fn() }));
vi.mock("../utils/documentRevision", () => revision);

import { attachCollab, collabRooms } from "../collab/collabServer";
import { documentEvents } from "../utils/documentEvents";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A browser-like client: a Y.Doc synced over the socket, and the control messages received. */
const connect = (port: number, { token = "good", origin = "http://localhost:5173", page = 2 } = {}) =>
  new Promise<{ socket: WebSocket; doc: Y.Doc; controls: { type: string }[]; send: (message: object) => void }>((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/collab/${page}`, { headers: { Cookie: `auth_token=${token}`, Origin: origin } });
    const doc = new Y.Doc();
    const controls: { type: string }[] = [];
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === socket) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      socket.send(encoding.toUint8Array(encoder));
    });
    socket.on("message", (data: Buffer, isBinary: boolean) => {
      if (!isBinary) return controls.push(JSON.parse(data.toString()));
      const decoder = decoding.createDecoder(new Uint8Array(data));
      if (decoding.readVarUint(decoder) !== 0) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.readSyncMessage(decoder, encoder, doc, socket);
      if (encoding.length(encoder) > 1) socket.send(encoding.toUint8Array(encoder));
    });
    socket.on("open", () => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeSyncStep1(encoder, doc);
      socket.send(encoding.toUint8Array(encoder));
      resolve({ socket, doc, controls, send: (message) => socket.send(JSON.stringify(message)) });
    });
    socket.on("error", reject);
  });

let server: Server;
let port: number;

beforeEach(async () => {
  resetDatabase();
  auth.userFromToken.mockReset().mockImplementation(async (token: string) => (token === "good" ? { id: 7, role: "USER" } : null));
  revision.reviseDocument.mockReset().mockResolvedValue({ last_update: new Date("2026-11-29T12:00:00Z") });
  db.userPermissions.findUnique.mockResolvedValue({ modifyDocument: true });
  db.document.findFirst.mockResolvedValue({ id: 2, type: "TEXT", text: "Bonjour" });
  server = createServer();
  attachCollab(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  collabRooms.clear();
  documentEvents.removeAllListeners();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe("real-time editing server", () => {
  it.each([
    ["no session", { token: "bad" }, "401"],
    ["another site", { origin: "https://evil.example" }, "403"],
  ])("refuses %s", async (_label, options, status) => {
    await expect(connect(port, options)).rejects.toThrow(status);
  });

  it("refuses users who cannot edit, and pages that are not text", async () => {
    db.userPermissions.findUnique.mockResolvedValueOnce({ modifyDocument: false });
    await expect(connect(port)).rejects.toThrow("403");
    db.document.findFirst.mockResolvedValueOnce({ id: 2, type: "TODO", text: "{}" });
    await expect(connect(port)).rejects.toThrow("404");
  });

  it("has the first client fill the room, then shares its edits and saves them once", async () => {
    const a = await connect(port);
    await wait(50);
    expect(a.controls).toEqual([{ type: "seed" }]);
    const b = await connect(port);
    await wait(50);
    expect(b.controls).toEqual([]);

    // A fills the room; B is told the room is ready and receives the content.
    a.doc.getText("t").insert(0, "Bonjour");
    a.send({ type: "seeded" });
    await wait(80);
    expect(b.controls).toEqual([{ type: "ready" }]);
    expect(b.doc.getText("t").toString()).toBe("Bonjour");

    b.doc.getText("t").insert(7, " à tous");
    await wait(80);
    expect(a.doc.getText("t").toString()).toBe("Bonjour à tous");

    // Both send the page's Markdown: one save, of the latest text.
    a.send({ type: "save", markdown: "Bonjour à" });
    b.send({ type: "save", markdown: "Bonjour à tous" });
    await wait(1000);
    expect(revision.reviseDocument).toHaveBeenCalledOnce();
    expect(revision.reviseDocument).toHaveBeenCalledWith(2, 7, { text: "Bonjour à tous" }, { mergeRecent: true });
    expect(a.controls).toContainEqual({ type: "saved", last_update: "2026-11-29T12:00:00.000Z" });
    a.socket.close();
    b.socket.close();
  });

  it("ignores writes from clients that are not filling an empty room", async () => {
    const a = await connect(port);
    const b = await connect(port);
    await wait(50);
    b.doc.getText("t").insert(0, "trop tôt");
    b.send({ type: "save", markdown: "trop tôt" });
    await wait(1000);
    expect(a.doc.getText("t").toString()).toBe("");
    expect(revision.reviseDocument).not.toHaveBeenCalled();
    a.socket.close();
    b.socket.close();
  });

  it("makes everyone reload when the page is changed elsewhere, not after its own saves", async () => {
    const a = await connect(port);
    await wait(50);
    a.send({ type: "seeded" });
    await wait(50);
    documentEvents.emit("revised", { id: 2, text: "Bonjour", last_update: new Date() });
    await wait(50);
    expect(a.controls).not.toContainEqual({ type: "reload", reason: "external-change" });

    const closed = new Promise((resolve) => a.socket.on("close", (code) => resolve(code)));
    documentEvents.emit("revised", { id: 2, text: "Réécrit par l’assistant", last_update: new Date() });
    expect(await closed).toBe(4000);
    expect(a.controls).toContainEqual({ type: "reload", reason: "external-change" });
    expect(collabRooms.has(2)).toBe(false);
  });

  it("saves what is pending when the last client leaves", async () => {
    const a = await connect(port);
    await wait(50);
    a.send({ type: "seeded" });
    a.send({ type: "save", markdown: "Dernière phrase" });
    await wait(30);
    a.socket.close();
    await wait(150);
    expect(revision.reviseDocument).toHaveBeenCalledWith(2, 7, { text: "Dernière phrase" }, { mergeRecent: true });
    expect(collabRooms.size).toBe(0);
  });
});
