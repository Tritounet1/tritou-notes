import { describe, expect, it } from "vitest";
import { addDays, dueState, formatDue } from "./todos";

describe("due dates", () => {
  it("places a due date against today", () => {
    const now = new Date(2026, 10, 29, 14, 0);
    expect(dueState("2026-11-28", "2026-11-29", now)).toBe("overdue");
    expect(dueState("2026-11-29T09:00", "2026-11-29", now)).toBe("overdue");
    expect(dueState("2026-11-29T18:00", "2026-11-29", now)).toBe("today");
    expect(dueState("2026-12-04", "2026-11-29", now)).toBe("soon");
    expect(dueState("2026-12-20", "2026-11-29", now)).toBe("later");
  });
  it("names close days and crosses months", () => {
    expect(addDays("2026-11-29", 3)).toBe("2026-12-02");
    expect(formatDue("2026-11-30T08:15", "2026-11-29")).toBe("Demain 08:15");
    expect(formatDue("2026-11-28", "2026-11-29")).toBe("Hier");
    expect(formatDue("2027-01-04", "2026-11-29")).toMatch(/4 janv\.? 2027/);
  });
});
