import { describe, expect, it } from "vitest";
import { nextIntervals, parseCards, schedule } from "../utils/flashcards";

const fresh = { interval: 0, ease: 2.5, reps: 0, lapses: 0 };
const now = new Date("2026-12-01T10:00:00Z");

describe("spaced repetition", () => {
  it("brings a new card back after 1, 3, then more days when it is known", () => {
    const first = schedule(fresh, "good", now);
    expect(first).toMatchObject({ interval: 1, reps: 1 });
    expect(first.due.toISOString()).toBe("2026-12-02T10:00:00.000Z");
    const second = schedule(first, "good", now);
    expect(second.interval).toBe(3);
    expect(schedule(second, "good", now).interval).toBe(8);
  });

  it("shows a forgotten card again in 10 minutes and makes it harder", () => {
    const known = { interval: 20, ease: 2.5, reps: 4, lapses: 0 };
    const again = schedule(known, "again", now);
    expect(again).toMatchObject({ interval: 0, reps: 0, lapses: 1, ease: 2.3 });
    expect(again.due.getTime() - now.getTime()).toBe(10 * 60 * 1000);
    expect(schedule(known, "hard", now)).toMatchObject({ interval: 24, ease: 2.35 });
    expect(schedule(known, "easy", now).interval).toBe(65);
    expect(schedule({ ...known, ease: 1.3 }, "again", now).ease).toBe(1.3);
  });

  it("labels the next intervals for the answer buttons", () => {
    expect(nextIntervals(fresh)).toEqual({ again: "10 min", hard: "1 j", good: "1 j", easy: "4 j" });
    expect(nextIntervals({ interval: 100, ease: 2.5, reps: 5, lapses: 0 }).good).toBe("8 mois");
  });

  it("reads the cards of a model's answer", () => {
    expect(parseCards('Voici :\n```json\n[{"question":"DNS ?","answer":"Traduit un nom en IP."},{"question":"","answer":"x"},{"q":1}]\n```')).toEqual([{ question: "DNS ?", answer: "Traduit un nom en IP." }]);
    expect(parseCards("pas de JSON")).toEqual([]);
    expect(parseCards("[{oops")).toEqual([]);
  });
});
