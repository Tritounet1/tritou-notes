import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { API_URL } from "../api";

// Connection of an open text page to its real-time room (api/src/collab/collabServer.ts):
// y-websocket wire format for the document and the cursors, JSON messages for the rest.
// Reconnects by itself; edits made while offline are merged when the connection is back.

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

export type CollabStatus = "connecting" | "live" | "offline";

export interface CollabHandlers {
  /** This client fills the empty room from the page's Markdown, then calls seeded(). */
  onSeed: () => void;
  /** The room has content: the editor can show it. */
  onReady: () => void;
  onSaved: (lastUpdate: string) => void;
  onSaveFailed: () => void;
  /** The page changed elsewhere (assistant, history…): reload it. */
  onReload: () => void;
  onStatus: (status: CollabStatus) => void;
  /** The room could not be joined (no WebSocket, refused…): edit the classic way. */
  onUnavailable: () => void;
}

export const collabUrl = (documentId: number) => `${API_URL.replace(/^http/, "ws")}/api/collab/${documentId}`;

/** A cursor colour per user (stable). */
export const userColor = (id: number | string) => {
  const colors = ["#257de0", "#f47230", "#00b894", "#e0a000", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
  return colors[Math.abs(Number(id) || 0) % colors.length];
};

export class CollabConnection {
  readonly doc = new Y.Doc();
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  private socket: WebSocket | null = null;
  private retries = 0;
  private everJoined = false;
  private closed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly documentId: number;
  private readonly handlers: CollabHandlers;

  constructor(documentId: number, handlers: CollabHandlers) {
    this.documentId = documentId;
    this.handlers = handlers;
    this.doc.on("update", this.onDocUpdate);
    this.awareness.on("update", this.onAwarenessUpdate);
    this.connect();
  }

  private send(data: Uint8Array | string) {
    // 1 = OPEN (not WebSocket.OPEN: the constant may be missing where WebSocket is replaced).
    if (this.socket && this.socket.readyState === 1) this.socket.send(data);
  }

  private onDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === this) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this.send(encoding.toUint8Array(encoder));
  };

  private onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === this) return;
    this.send(this.awarenessMessage([...added, ...updated, ...removed]));
  };

  private awarenessMessage(ids: number[]) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(this.awareness, ids));
    return encoding.toUint8Array(encoder);
  }

  private connect() {
    if (this.closed) return;
    this.handlers.onStatus(this.everJoined ? "offline" : "connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(collabUrl(this.documentId));
    } catch {
      this.handlers.onUnavailable();
      return;
    }
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    let opened = false;

    socket.onopen = () => {
      opened = true;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, this.doc);
      socket.send(encoding.toUint8Array(encoder));
      if (this.awareness.getLocalState() !== null) socket.send(this.awarenessMessage([this.doc.clientID]));
    };

    socket.onmessage = (event: MessageEvent) => {
      if (typeof event.data === "string") return this.onControl(event.data);
      const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer));
      const type = decoding.readVarUint(decoder);
      if (type === MESSAGE_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
        if (encoding.length(encoder) > 1) this.send(encoding.toUint8Array(encoder));
      } else if (type === MESSAGE_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
      }
    };

    socket.onclose = (event: CloseEvent) => {
      this.socket = null;
      // Other people's cursors go; ours stays, to be sent again on reconnection.
      const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID);
      awarenessProtocol.removeAwarenessStates(this.awareness, others, this);
      if (this.closed || event.code === 4000) return;
      if (!this.everJoined && (!opened || this.retries >= 1)) {
        // Never joined (refused, no WebSocket through the proxy…): edit the classic way.
        this.handlers.onUnavailable();
        return;
      }
      this.retries += 1;
      this.handlers.onStatus("offline");
      this.retryTimer = setTimeout(() => this.connect(), Math.min(10_000, 500 * 2 ** this.retries));
    };
  }

  private onControl(data: string) {
    let message: { type?: string; last_update?: string };
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message.type === "seed") {
      this.joined();
      // Back after a disconnection, into a room that was emptied: our document fills it.
      if (this.doc.getXmlFragment("default").length > 0) this.seeded();
      else this.handlers.onSeed();
    } else if (message.type === "ready") {
      this.joined();
      this.handlers.onReady();
    } else if (message.type === "saved" && message.last_update) this.handlers.onSaved(message.last_update);
    else if (message.type === "save-failed") this.handlers.onSaveFailed();
    else if (message.type === "reload") {
      this.closed = true;
      this.handlers.onReload();
    }
  }

  private joined() {
    this.everJoined = true;
    this.retries = 0;
    this.handlers.onStatus("live");
  }

  seeded() {
    this.send(JSON.stringify({ type: "seeded" }));
  }

  /** The page's Markdown after a local edit (the server saves it). */
  save(markdown: string) {
    this.send(JSON.stringify({ type: "save", markdown }));
  }

  private destroyed = false;

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "local");
    this.socket?.close(1000);
    this.doc.off("update", this.onDocUpdate);
    this.awareness.off("update", this.onAwarenessUpdate);
    this.awareness.destroy();
    this.doc.destroy();
  }
}
