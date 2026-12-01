import { describe, expect, it } from "vitest";
import { splitTitleEmoji } from "./titleEmoji";

describe("splitTitleEmoji", () => {
  it("splits a leading emoji from the title", () => {
    expect(splitTitleEmoji("🎸 Guitare (musique)")).toEqual({ emoji: "🎸", rest: "Guitare (musique)" });
    expect(splitTitleEmoji("⚙️ 04 — Processus")).toEqual({ emoji: "⚙️", rest: "04 — Processus" });
    expect(splitTitleEmoji("👩‍💻Code")).toEqual({ emoji: "👩‍💻", rest: "Code" });
  });
  it("ignores titles without a leading emoji, or made of one only", () => {
    expect(splitTitleEmoji("Guitare 🎸")).toBeNull();
    expect(splitTitleEmoji("🎸")).toBeNull();
    expect(splitTitleEmoji("2026 — Budget")).toBeNull();
  });
});
