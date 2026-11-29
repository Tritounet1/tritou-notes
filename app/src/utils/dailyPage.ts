import { apiFetch } from "../api";

/** Opens (or creates) today's journal page; returns its id. */
export const openDailyPage = async () => {
  const res = await apiFetch("/api/documents/daily", { method: "POST" });
  if (!res.ok) throw new Error("La page du jour n’a pas pu être ouverte.");
  return (await res.json()) as { id: number; created: boolean };
};
