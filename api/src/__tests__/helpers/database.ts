import { vi } from "vitest";

const models = ["user", "userPermissions", "invitation", "document", "documentImage", "documentHistory", "conversation", "aiMessage", "folder", "scraper", "instanceScrape", "instanceScrapeHistory", "scrapingScheduler", "settings", "mcpToken", "schedulerAlert", "notification", "aiSchedule", "todoReminder", "documentFavorite", "documentVisit", "comment", "notificationChannel", "aiTurn", "aiUsageMonth", "pageChunk", "documentFile", "flashcard"] as const;
const methods = ["findUnique", "findFirst", "findFirstOrThrow", "findMany", "create", "createMany", "update", "updateMany", "upsert", "delete", "deleteMany", "count", "groupBy"] as const;
export const db = Object.fromEntries(models.map(model => [model, Object.fromEntries(methods.map(method => [method, vi.fn()]))])) as Record<typeof models[number], Record<typeof methods[number], ReturnType<typeof vi.fn>>>;
// Non-enumerable so loops over the models skip it. Array form: the queries were already started by the mocks;
// callback form: the callback gets the same mocks as its transaction client.
Object.defineProperty(db, "$transaction", { value: (queries: Promise<unknown>[] | ((tx: unknown) => unknown)) => (typeof queries === "function" ? queries(db) : Promise.all(queries)), enumerable: false });
/** Raw SQL (conversation search): non-enumerable too, reset with the models. */
export const queryRaw = vi.fn();
Object.defineProperty(db, "$queryRaw", { value: queryRaw, enumerable: false, configurable: true });
export const user = { id: 7, email: "user@example.com", username: "user", role: "ADMIN", password: "stored-hash" };
export function resetDatabase() {
  for (const model of Object.values(db)) {
    for (const [method, mock] of Object.entries(model)) {
      mock.mockReset();
      mock.mockResolvedValue(method === "findMany" || method === "groupBy" ? [] : method === "count" ? 1 : { id: 12 });
    }
  }
  queryRaw.mockReset();
  queryRaw.mockResolvedValue([]);
  db.user.findFirst.mockResolvedValue(user);
  db.user.findUnique.mockResolvedValue(user);
  db.user.create.mockResolvedValue(user);
  db.user.update.mockResolvedValue(user);
  db.user.delete.mockResolvedValue(user);
}
