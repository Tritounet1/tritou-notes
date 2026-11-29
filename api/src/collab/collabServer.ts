import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { WebSocket, WebSocketServer } from "ws";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import config from "../config/config";
import { prisma } from "../config/prismaClient";
import { userFromToken } from "../middlewares/authMiddleware";
import { documentEvents } from "../utils/documentEvents";
import { reviseDocument } from "../utils/documentRevision";

// Real-time editing of text pages: a Yjs room per open page, over a WebSocket on
// /api/collab/:id (y-websocket wire format for sync and awareness, plus JSON control messages).
//
// Pages stay stored as Markdown, which only the browser can produce (TipTap). So:
// - the first client of an empty room fills it from the page's Markdown ("seed"), the others
//   wait for "ready";
// - clients send the page's Markdown after their edits ("save"); the server saves it (debounced,
//   once per change) as a normal revision, and tells everyone the new version ("saved");
// - a revision made elsewhere (assistant, history restore…) resets the room: everyone reloads.
// Rooms live in this process: the API must run as a single instance for rooms to be shared.

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const SAVE_DELAY_MS = 800;
const PATH = /^\/api\/collab\/(\d+)\/?$/;

interface Client {
  userId: number;
  /** Awareness ids this connection announced (removed when it leaves). */
  awarenessIds: Set<number>;
  ready: boolean;
}

interface Room {
  id: number;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  clients: Map<WebSocket, Client>;
  seeded: boolean;
  seeder: WebSocket | null;
  /** Text last saved by this room (its own revisions are not "external"). */
  savedText: string;
  pending: { markdown: string; userId: number } | null;
  saveTimer: ReturnType<typeof setTimeout> | null;
}

const rooms = new Map<number, Room>();

const send = (socket: WebSocket, data: Uint8Array | string) => {
  if (socket.readyState === WebSocket.OPEN) socket.send(data);
};
const control = (socket: WebSocket, message: Record<string, unknown>) => send(socket, JSON.stringify(message));

const awarenessMessage = (awareness: awarenessProtocol.Awareness, ids: number[]) => {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, ids));
  return encoding.toUint8Array(encoder);
};

const flushSave = async (room: Room) => {
  if (room.saveTimer) clearTimeout(room.saveTimer);
  room.saveTimer = null;
  const pending = room.pending;
  room.pending = null;
  if (!pending || pending.markdown === room.savedText) return;
  // Set before saving: the "revised" event of this save must not look external.
  room.savedText = pending.markdown;
  try {
    const document = await reviseDocument(room.id, pending.userId, { text: pending.markdown }, { mergeRecent: true });
    for (const socket of room.clients.keys()) control(socket, { type: "saved", last_update: document.last_update });
  } catch (error) {
    console.error(`Collab: could not save page ${room.id}:`, error);
    for (const socket of room.clients.keys()) control(socket, { type: "save-failed" });
  }
};

const closeRoom = (room: Room, reason: string) => {
  rooms.delete(room.id);
  if (room.saveTimer) clearTimeout(room.saveTimer);
  for (const socket of room.clients.keys()) {
    control(socket, { type: "reload", reason });
    socket.close(4000, reason);
  }
  room.awareness.destroy();
  room.doc.destroy();
};

const getRoom = (id: number, savedText: string) => {
  const existing = rooms.get(id);
  if (existing) return existing;
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null);
  const room: Room = { id, doc, awareness, clients: new Map(), seeded: false, seeder: null, savedText, pending: null, saveTimer: null };
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const message = encoding.toUint8Array(encoder);
    for (const socket of room.clients.keys()) if (socket !== origin) send(socket, message);
  });
  awareness.on("update", ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    const changed = [...added, ...updated, ...removed];
    const client = origin instanceof WebSocket ? room.clients.get(origin) : undefined;
    if (client) {
      added.forEach((awarenessId) => client.awarenessIds.add(awarenessId));
      removed.forEach((awarenessId) => client.awarenessIds.delete(awarenessId));
    }
    const message = awarenessMessage(awareness, changed);
    for (const socket of room.clients.keys()) send(socket, message);
  });
  rooms.set(id, room);
  return room;
};

/** The next client fills an empty room (the previous seeder left, or none yet). */
const assignSeeder = (room: Room) => {
  if (room.seeded || room.seeder) return;
  const next = room.clients.keys().next().value;
  if (!next) return;
  room.seeder = next;
  control(next, { type: "seed" });
};

const markReady = (room: Room) => {
  for (const [socket, client] of room.clients) {
    if (client.ready) continue;
    client.ready = true;
    control(socket, { type: "ready" });
  }
};

const onMessage = (room: Room, socket: WebSocket, client: Client, data: Buffer, isBinary: boolean) => {
  if (!isBinary) {
    let message: { type?: string; markdown?: unknown };
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (message.type === "seeded" && room.seeder === socket) {
      room.seeded = true;
      room.seeder = null;
      markReady(room);
    } else if (message.type === "save" && typeof message.markdown === "string" && room.seeded) {
      room.pending = { markdown: message.markdown, userId: client.userId };
      if (room.saveTimer) clearTimeout(room.saveTimer);
      room.saveTimer = setTimeout(() => void flushSave(room), SAVE_DELAY_MS);
    }
    return;
  }
  const decoder = decoding.createDecoder(new Uint8Array(data));
  const type = decoding.readVarUint(decoder);
  if (type === MESSAGE_SYNC) {
    // Before the room is filled, only its seeder may write to it.
    if (!room.seeded && room.seeder !== socket) {
      const peek = decoding.createDecoder(new Uint8Array(data));
      decoding.readVarUint(peek);
      if (decoding.readVarUint(peek) !== syncProtocol.messageYjsSyncStep1) return;
    }
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.readSyncMessage(decoder, encoder, room.doc, socket);
    if (encoding.length(encoder) > 1) send(socket, encoding.toUint8Array(encoder));
  } else if (type === MESSAGE_AWARENESS) {
    awarenessProtocol.applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(decoder), socket);
  }
};

const onConnection = (room: Room, socket: WebSocket, userId: number) => {
  const client: Client = { userId, awarenessIds: new Set(), ready: false };
  room.clients.set(socket, client);

  socket.on("message", (data: Buffer, isBinary: boolean) => {
    try {
      onMessage(room, socket, client, data, isBinary);
    } catch (error) {
      console.error(`Collab: bad message on page ${room.id}:`, error);
    }
  });
  socket.on("close", () => {
    room.clients.delete(socket);
    awarenessProtocol.removeAwarenessStates(room.awareness, [...client.awarenessIds], null);
    if (room.seeder === socket) {
      room.seeder = null;
      assignSeeder(room);
    }
    if (!room.clients.size) {
      // Last one out: save what is pending, then the room goes (the next visit starts from the page).
      rooms.delete(room.id);
      void flushSave(room).finally(() => {
        room.awareness.destroy();
        room.doc.destroy();
      });
    }
  });

  // Sync step 1 (what the server has), then who is here.
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(encoder, room.doc);
  send(socket, encoding.toUint8Array(encoder));
  const present = [...room.awareness.getStates().keys()];
  if (present.length) send(socket, awarenessMessage(room.awareness, present));

  if (room.seeded) {
    client.ready = true;
    control(socket, { type: "ready" });
  } else assignSeeder(room);
};

const canEdit = async (userId: number, role: string) => {
  if (role === "ADMIN") return true;
  const permissions = await prisma.userPermissions.findUnique({ where: { userId } });
  return permissions?.modifyDocument === true;
};

const cookieValue = (header: string | undefined, name: string) => {
  const match = header?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
};

const refuse = (socket: Duplex, status: number, message: string) => {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
};

/** Checks the session, the origin and the page; returns the room's page and user. */
const authorize = async (request: IncomingMessage) => {
  const match = PATH.exec(new URL(request.url ?? "/", "http://local").pathname);
  if (!match) return null;
  // The session cookie is sent by the browser from any site: only the app may open a room.
  const origin = request.headers.origin;
  if (origin && origin !== config.frontendUrl && origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`) return { status: 403 };
  const token = cookieValue(request.headers.cookie, "auth_token");
  const user = token ? await userFromToken(token).catch(() => null) : null;
  if (!user) return { status: 401 };
  if (!(await canEdit(user.id, user.role))) return { status: 403 };
  const page = await prisma.document.findFirst({ where: { id: Number(match[1]), deleted_at: null }, select: { id: true, type: true, text: true } });
  if (!page || page.type !== "TEXT") return { status: 404 };
  return { status: 200, page, userId: user.id };
};

export const attachCollab = (server: Server) => {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!PATH.test(new URL(request.url ?? "/", "http://local").pathname)) return;
    authorize(request)
      .then((result) => {
        if (!result || result.status !== 200 || !("page" in result) || !result.page) {
          return refuse(socket, result?.status ?? 404, result?.status === 401 ? "Unauthorized" : result?.status === 403 ? "Forbidden" : "Not Found");
        }
        const { page, userId } = result;
        wss.handleUpgrade(request, socket, head, (ws) => onConnection(getRoom(page.id, page.text), ws, userId!));
      })
      .catch(() => refuse(socket, 500, "Internal Server Error"));
  });

  // A revision made elsewhere (assistant, history, another tab without collaboration…): the
  // room's content is stale, everyone reloads the page.
  documentEvents.on("revised", ({ id, text }) => {
    const room = rooms.get(id);
    if (!room || text === room.savedText || text === room.pending?.markdown) return;
    closeRoom(room, "external-change");
  });

  return wss;
};

/** For tests. */
export const collabRooms = rooms;
