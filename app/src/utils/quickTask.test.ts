import { describe, expect, it } from "vitest";
import { parseQuickTask } from "./quickTask";

// Sunday 29 November 2026.
const now = new Date(2026, 10, 29, 10);

describe("quick task syntax", () => {
  it("reads due dates and priority from the text", () => {
    expect(parseQuickTask("Appeler le garage demain !", now)).toEqual({ title: "Appeler le garage", due: "2026-11-30", priority: "high" });
    expect(parseQuickTask("Payer le loyer lundi", now)).toEqual({ title: "Payer le loyer", due: "2026-11-30", priority: undefined });
    expect(parseQuickTask("Réunion vendredi", now).due).toBe("2026-12-04");
    expect(parseQuickTask("Courses aujourd’hui", now).due).toBe("2026-11-29");
    expect(parseQuickTask("Dentiste 3/12", now).due).toBe("2026-12-03");
    expect(parseQuickTask("Impôts 15/05", now).due).toBe("2027-05-15");
    expect(parseQuickTask("Lire un livre", now)).toEqual({ title: "Lire un livre", due: undefined, priority: undefined });
  });
});
