import type { Prisma } from "../generated/prisma/client";

/** A stored scrape response is a result unless it is an `{ error }` written by a failed run. */
export const isScrapeResult = (response: Prisma.JsonValue | null | undefined): response is Prisma.JsonValue =>
  response !== null && response !== undefined && !(typeof response === "object" && !Array.isArray(response) && "error" in response);
