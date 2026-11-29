import { describe, expect, it } from "vitest";
import { diffBlocks, diffWords, readableVersion, restoreBlock, splitBlocks } from "./textDiff";

describe("history diff", () => {
  it("splits Markdown into blocks", () => {
    expect(splitBlocks("# Titre\n\nUn\ndeux\n\n\n- a\n- b\n")).toEqual(["# Titre", "Un\ndeux", "- a\n- b"]);
  });

  it("aligns blocks and pairs a removed block with the added one as a change", () => {
    expect(diffBlocks("A\n\nLe chat noir dort\n\nC", "A\n\nLe chat noir dort bien\n\nC\n\nD")).toEqual([
      { type: "same", text: "A" },
      { type: "changed", before: "Le chat noir dort", after: "Le chat noir dort bien" },
      { type: "same", text: "C" },
      { type: "added", text: "D" },
    ]);
    expect(diffBlocks("A\n\nB", "A")).toEqual([{ type: "same", text: "A" }, { type: "removed", text: "B" }]);
    // Unrelated paragraphs are not shown as one edited block.
    expect(diffBlocks("Le budget est en discussion.", "Intro de la réunion avec toute l’équipe.")).toEqual([
      { type: "removed", text: "Le budget est en discussion." },
      { type: "added", text: "Intro de la réunion avec toute l’équipe." },
    ]);
  });

  it("marks the words that changed", () => {
    expect(diffWords("Le chat dort", "Le chien dort")).toEqual([
      { type: "same", text: "Le " },
      { type: "removed", text: "chat" },
      { type: "added", text: "chien" },
      { type: "same", text: " dort" },
    ]);
  });

  it("puts one block back, where it was", () => {
    const version = "Intro\n\nParagraphe supprimé\n\nFin";
    const now = "Intro\n\nFin\n\nAjout";
    const changes = diffBlocks(version, now);
    const removed = changes.findIndex((change) => change.type === "removed");
    expect(restoreBlock(version, now, removed)).toBe("Intro\n\nParagraphe supprimé\n\nFin\n\nAjout\n");
    const edited = diffBlocks("A\n\nLe texte ancien ici", "A\n\nLe texte nouveau ici");
    expect(restoreBlock("A\n\nLe texte ancien ici", "A\n\nLe texte nouveau ici", edited.findIndex((change) => change.type === "changed"))).toBe("A\n\nLe texte ancien ici\n");
  });

  it("shows to-do lists and spreadsheets as text", () => {
    expect(readableVersion("TODO", JSON.stringify({ todos: [{ title: "Pain", completed: true }, { title: "Lait", parentId: "x", due: "2026-12-01" }] }))).toBe("- [x] Pain\n\n  - [ ] Lait (échéance 2026-12-01)");
    expect(readableVersion("EXCEL", JSON.stringify({ B1: { value: "2" }, A10: { value: "x" }, A2: { formula: "=B1*2", value: "" }, _widths: {} }))).toBe("A2 : =B1*2\n\nA10 : x\n\nB1 : 2");
  });
});
