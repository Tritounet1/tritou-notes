import type { CollabStatus } from "../editor/collab";
import type { CollabPeer } from "../hooks/useCollab";

// Who else is editing the page right now (real-time editing).

const initials = (name: string) => name.trim().slice(0, 2).toUpperCase() || "?";

export const CollabPresence = ({ peers, status }: { peers: CollabPeer[]; status: CollabStatus }) => {
  // One avatar per person, even with several tabs open.
  const people = [...new Map(peers.map((peer) => [peer.name, peer])).values()];
  const label = people.length
    ? `En direct avec ${people.map((peer) => peer.name).join(", ")}`
    : status === "live"
      ? "Édition en direct : les autres personnes qui ouvrent la page verront vos modifications"
      : "Connexion à l’édition en direct…";
  return (
    <span title={label} aria-label={label} className="flex items-center gap-1.5 px-1">
      {people.length > 0 ? (
        <span className="flex -space-x-1.5">
          {people.slice(0, 4).map((peer) => (
            <span key={peer.id} className="flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold text-white ring-2 ring-paper" style={{ backgroundColor: peer.color }}>
              {initials(peer.name)}
            </span>
          ))}
          {people.length > 4 && <span className="flex h-6 w-6 items-center justify-center rounded-full bg-chip text-[10px] font-bold text-ink-2 ring-2 ring-paper">+{people.length - 4}</span>}
        </span>
      ) : (
        <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${status === "live" ? "bg-neon-dot" : "bg-stone"}`} />
      )}
      <span className="text-muted">En direct</span>
    </span>
  );
};
