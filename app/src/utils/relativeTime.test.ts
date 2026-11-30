import { describe, expect, it } from "vitest";
import { relativeTime } from "./relativeTime";

describe("relativeTime", () => {
  const now = new Date(2026, 10, 30, 13, 0);
  it("counts minutes, hours, then days", () => {
    expect(relativeTime(new Date(2026, 10, 30, 12, 59, 40).toISOString(), now)).toBe("à l’instant");
    expect(relativeTime(new Date(2026, 10, 30, 12, 55).toISOString(), now)).toBe("il y a 5 min");
    expect(relativeTime(new Date(2026, 10, 30, 9, 30).toISOString(), now)).toBe("il y a 3 h");
    expect(relativeTime(new Date(2026, 10, 29, 8, 0).toISOString(), now)).toBe("hier");
    expect(relativeTime(new Date(2026, 10, 26, 8, 0).toISOString(), now)).toBe("il y a 4 j");
  });
  it("shows the date of older events", () => {
    expect(relativeTime(new Date(2026, 10, 12, 8, 0).toISOString(), now)).toMatch(/^12 nov/);
    expect(relativeTime(new Date(2025, 10, 12, 8, 0).toISOString(), now)).toMatch(/2025/);
  });
});
