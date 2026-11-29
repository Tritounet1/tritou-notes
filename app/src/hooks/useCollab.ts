import { useEffect, useRef, useState } from "react";
import { CollabConnection, type CollabStatus } from "../editor/collab";

// The real-time room of an open text page: whether the editor waits for it, fills it, shows it,
// or edits the classic way (no room reachable), and who else is on the page.

export type CollabMode = "pending" | "seed" | "ready" | "classic";

export interface CollabPeer {
  id: number;
  name: string;
  color: string;
}

interface Options {
  user: { name: string; color: string };
  onSaved: (lastUpdate: string) => void;
  onSaveFailed: () => void;
  onReload: () => void;
}

/** After this long without joining a room, the page is edited the classic way. */
const JOIN_TIMEOUT_MS = 4000;

/** `documentId` null: no real-time editing (not a text page, read-only…). `session` reconnects when it changes. */
export const useCollab = (documentId: number | null, session: number, options: Options) => {
  const [state, setState] = useState<{ key: string; mode: CollabMode; status: CollabStatus; peers: CollabPeer[]; connection: CollabConnection | null }>({
    key: "",
    mode: "classic",
    status: "connecting",
    peers: [],
    connection: null,
  });
  const live = useRef(options);
  useEffect(() => {
    live.current = options;
  });

  useEffect(() => {
    if (documentId === null || typeof WebSocket === "undefined") return;
    const key = `${documentId}-${session}`;
    let joined = false;
    // Not joined in time, or refused: the page is edited the classic way, without the room.
    const giveUp = () => {
      if (joined) return;
      update({ mode: "classic", connection: null });
      connection.destroy();
    };
    const update = (changes: Partial<typeof state>) => setState((previous) => (previous.key === key ? { ...previous, ...changes } : previous));
    const connection = new CollabConnection(documentId, {
      onSeed: () => {
        joined = true;
        update({ mode: "seed" });
      },
      onReady: () => {
        joined = true;
        // Seeded by us, or back after a disconnection: the editor is already showing the room.
        setState((previous) => (previous.key === key && previous.mode === "pending" ? { ...previous, mode: "ready" } : previous));
      },
      onSaved: (lastUpdate) => live.current.onSaved(lastUpdate),
      onSaveFailed: () => live.current.onSaveFailed(),
      onReload: () => live.current.onReload(),
      onStatus: (status) => update({ status }),
      // Can be called from the constructor: after it returns.
      onUnavailable: () => queueMicrotask(giveUp),
    });
    connection.awareness.setLocalStateField("user", live.current.user);
    const onPresence = () => {
      const peers: CollabPeer[] = [];
      connection.awareness.getStates().forEach((value, id) => {
        const user = (value as { user?: { name?: string; color?: string } }).user;
        if (id !== connection.doc.clientID && user?.name) peers.push({ id, name: user.name, color: user.color ?? "#888" });
      });
      update({ peers });
    };
    connection.awareness.on("change", onPresence);
    setState({ key, mode: "pending", status: "connecting", peers: [], connection });
    const timeout = setTimeout(giveUp, JOIN_TIMEOUT_MS);
    return () => {
      clearTimeout(timeout);
      connection.awareness.off("change", onPresence);
      connection.destroy();
      setState((previous) => (previous.key === key ? { ...previous, key: "", mode: "classic", connection: null, peers: [] } : previous));
    };
  }, [documentId, session]);

  const active = documentId !== null && state.key === `${documentId}-${session}`;
  return {
    mode: active ? state.mode : ("classic" as CollabMode),
    status: state.status,
    peers: active ? state.peers : [],
    connection: active && state.mode !== "classic" ? state.connection : null,
  };
};
