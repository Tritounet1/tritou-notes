import { describe, expect, it } from "vitest";
import { monthGrid, moveDue } from "./calendar";

describe("calendar", () => {
  it("lays a month out in whole weeks, Monday first", () => {
    const december = monthGrid(2026, 11);
    expect(december[0]).toEqual({ day: "2026-11-30", date: 30, inMonth: false });
    expect(december.find((cell) => cell.day === "2026-12-01")).toMatchObject({ inMonth: true });
    expect(december.length % 7).toBe(0);
    expect(december.at(-1)!.day >= "2026-12-31").toBe(true);
  });
  it("keeps the time when a task changes day", () => {
    expect(moveDue("2026-12-01T18:00", "2026-12-05")).toBe("2026-12-05T18:00");
    expect(moveDue("2026-12-01", "2026-12-05")).toBe("2026-12-05");
    expect(moveDue(undefined, "2026-12-05")).toBe("2026-12-05");
  });
});
