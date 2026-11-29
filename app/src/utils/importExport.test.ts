import { describe, expect, it } from "vitest";
import { serializeWebLink } from "./webLinks";
import { cellsToCsv, csvToCells, exportMarkdown, notionName, parseCsv, planImport, resolvePath, rewriteImported, todosToMarkdown } from "./importExport";

describe("export", () => {
  it("turns app blocks into portable Markdown", () => {
    const text = ["Voir [Courses](/document/3).", "::page[5]::", "::scheduler[2]::", serializeWebLink({ id: "l", url: "https://example.com", mode: "preview", title: "Exemple" })].join("\n");
    expect(exportMarkdown("Notes", text, new Map([[5, "Sous-page"]]), "https://notes.example")).toBe(
      "# Notes\n\nVoir [Courses](https://notes.example/document/3).\n[Sous-page](https://notes.example/document/5)\n> Données live du planificateur #2 : https://notes.example/scraping-scheduler/2\n[Exemple](https://example.com)\n",
    );
  });
  it("exports to-dos as a checklist and spreadsheets as CSV", () => {
    expect(todosToMarkdown("Courses", JSON.stringify({ todos: [{ title: "Pain", completed: true }, { title: "Lait", description: "demi-écrémé" }] }))).toBe("# Courses\n\n- [x] Pain\n- [ ] Lait\n  demi-écrémé\n");
    expect(todosToMarkdown("Voyage", JSON.stringify({ todos: [{ id: "a", title: "Préparer", due: "2026-12-01" }, { id: "b", title: "Billets", parentId: "a", due: "2026-11-30T18:00" }] }))).toBe("# Voyage\n\n- [ ] Préparer (échéance 2026-12-01)\n  - [ ] Billets (échéance 2026-11-30 18:00)\n");
    expect(cellsToCsv(JSON.stringify({ A1: { value: "Nom" }, B1: { value: "Prix" }, A2: { value: "Lampe, laiton" }, B2: { value: "39" }, B3: { value: "", formula: "=B2*2" }, _widths: { A: 200 } }))).toBe('Nom,Prix\n"Lampe, laiton",39\n,78\n');
  });
});

describe("import", () => {
  it("reads CSV with quotes, newlines in fields and semicolons", () => {
    expect(parseCsv('﻿a,"b, c","d ""e"""\n1,"2\n3",4\r\n\n')).toEqual([["a", "b, c", 'd "e"'], ["1", "2\n3", "4"]]);
    expect(parseCsv("x;y\n1;2")).toEqual([["x", "y"], ["1", "2"]]);
    expect(parseCsv("a\tb, c\n1\t2")).toEqual([["a", "b, c"], ["1", "2"]]);
    expect(csvToCells([["Nom", "Prix"], ["Lampe", " 39 "]])).toEqual({ A1: { value: "Nom" }, B1: { value: "Prix" }, A2: { value: "Lampe" }, B2: { value: "39" } });
  });

  it("names Notion files without their id", () => {
    expect(notionName("Export/Projet%20X 0123456789abcdef0123456789abcdef.md")).toBe("Projet X");
    expect(notionName("Base 01234567-89ab-cdef-0123-456789abcdef.csv")).toBe("Base");
  });

  it("plans pages parents first, titled from their heading, and links them together", () => {
    const id = "0123456789abcdef0123456789abcdef";
    const plan = planImport([
      { path: `Projet ${id}/Tâches ${id}.md`, kind: "markdown", content: "# Tâches\n\nVoir le [projet](../Projet%20" + id + ".md) et ![schéma](Tâches%20" + id + "/plan.png)" },
      { path: `Projet ${id}.md`, kind: "markdown", content: "# Projet\n\nIntro [tâches](Projet%20" + id + "/T%C3%A2ches%20" + id + ".md)" },
      { path: "notes.md", kind: "markdown", content: "Sans titre" },
    ]);
    expect(plan.map((node) => [node.title, node.parent])).toEqual([["notes", null], ["Projet", null], ["Tâches", `Projet ${id}.md`]]);
    const ids = new Map([[`Projet ${id}.md`, 10], [`Projet ${id}/Tâches ${id}.md`, 11]]);
    expect(rewriteImported(plan[1], ids, () => null)).toBe("Intro [tâches](/document/11)");
    const images: string[] = [];
    expect(rewriteImported(plan[2], ids, (path) => (images.push(path), "\n::image[x]::\n"))).toBe("Voir le [projet](/document/10) et \n::image[x]::\n");
    expect(images).toEqual([`Projet ${id}/Tâches ${id}/plan.png`]);
    expect(resolvePath("a/b/c.md", "../d%20e.md")).toBe("a/d e.md");
  });
});

describe("table of contents export", () => {
  it("writes the headings as a linked list", () => {
    expect(exportMarkdown("P", "::toc[]::\n\n# Projet Alpha\n\n## Étape 1 : début\n", new Map(), "https://x")).toBe("# P\n\n- [Projet Alpha](#projet-alpha)\n  - [Étape 1 : début](#étape-1-début)\n\n# Projet Alpha\n\n## Étape 1 : début\n\n");
  });
});
