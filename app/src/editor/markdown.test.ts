import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { serializeWebLink } from "../utils/webLinks";
import { markdownExtensions } from "./markdownNodes";
import { filterSlashCommands } from "./slashCommands";

const roundTrip = (markdown: string) => {
  const editor = new Editor({ extensions: markdownExtensions(), content: markdown, contentType: "markdown" });
  const output = editor.getMarkdown();
  const types = editor.getJSON().content?.map((node) => node.type);
  editor.destroy();
  return { output, types };
};

const link = serializeWebLink({ id: "l1", url: "https://example.com/a", mode: "preview", title: "Exemple" });

describe("text page Markdown", () => {
  it("keeps a typical page as it is", () => {
    const page = [
      "# Titre",
      "",
      "Du **gras**, de l’*italique*, ~~barré~~, du `code` et un [lien](https://example.com).",
      "Une seconde ligne.",
      "",
      "- un",
      "- deux",
      "  - imbriqué",
      "",
      "1. premier",
      "2. second",
      "",
      "- [ ] à faire",
      "- [x] fait",
      "",
      "> Une citation",
      "",
      "---",
      "",
      "![photo](https://example.com/a.png)",
    ].join("\n");
    expect(roundTrip(page).output).toBe(page);
  });

  it("keeps app blocks as their exact source line, each on its own line", () => {
    const { output, types } = roundTrip(`Avant\n::scheduler[12]::\n::page[3]::\n${link}\n::image[%7B%7D]::\nAprès`);
    expect(types).toEqual(["paragraph", "embedBlock", "embedBlock", "embedBlock", "paragraph"]);
    // The invalid image block stays text (escaped so it is not read as a block either).
    expect(output).toBe(`Avant\n\n::scheduler[12]::\n\n::page[3]::\n\n${link}\n\n::image\\[%7B%7D\\]::\nAprès`);
  });

  it("leaves a block marker in the middle of a line as text", () => {
    const { types, output } = roundTrip("Voir ::scheduler[4]:: ici");
    expect(types).toEqual(["paragraph"]);
    expect(roundTrip(output).types).toEqual(["paragraph"]);
  });

  it("stores code blocks with a fence longer than any fence inside them", () => {
    const { output, types } = roundTrip("````md\n```ts\nconst a = 1;\n```\n````");
    expect(types).toEqual(["codeFence"]);
    expect(output).toBe("````md\n```ts\nconst a = 1;\n```\n````");
    expect(roundTrip("```\n```").output).toBe("```\n```");
  });

  it("keeps &, < and > readable unless they would become HTML", () => {
    expect(roundTrip("Tom & Jerry, 2 < 3 et 4 > 1").output).toBe("Tom & Jerry, 2 < 3 et 4 > 1");
    expect(roundTrip("&amp;lt; et &lt;b&gt;").output).toBe("&amp;lt; et &lt;b>");
    expect(roundTrip("`a &amp; <b>`").output).toBe("`a &amp; <b>`");
  });

  it("reads tables and writes them back as GFM tables", () => {
    const { output, types } = roundTrip("| A | B |\n| --- | --- |\n| 1 | 2 |");
    expect(types).toEqual(["table"]);
    expect(roundTrip(output).output).toBe(output);
    expect(output).toMatch(/\| A +\| B +\|/);
  });
});

describe("slash menu", () => {
  const can = () => true;
  it("matches labels and keywords without accents, former /names included", () => {
    expect(filterSlashCommands("tit", can).map((command) => command.id)).toEqual(["h1", "h2", "h3"]);
    expect(filterSlashCommands("separ", can).map((command) => command.id)).toEqual(["divider"]);
    expect(filterSlashCommands("checkbox", can).map((command) => command.id)).toEqual(["todo"]);
    expect(filterSlashCommands("planificateur", can).map((command) => command.id)).toEqual(["scheduler"]);
  });
  it("hides commands the user may not use", () => {
    expect(filterSlashCommands("image", () => false).map((command) => command.id)).toEqual(["image"]);
    expect(filterSlashCommands("image", can).map((command) => command.id)).toEqual(["image", "image-ia"]);
  });
});
