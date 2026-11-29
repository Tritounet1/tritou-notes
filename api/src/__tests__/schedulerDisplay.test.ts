import { describe, expect, it } from "vitest";
import { parseSchedulerDisplay } from "../utils/schedulerDisplay";

const invalid = (value: unknown) => {
  try {
    parseSchedulerDisplay(value);
  } catch (error) {
    return error as Error & { status?: number };
  }
  throw new Error("expected the display to be refused");
};

describe("scheduler display validation", () => {
  it("keeps a full configuration and drops unknown keys", () => {
    const display = parseSchedulerDisplay({
      layout: "gallery", columns: 4, items: "products", group_by_url: true, sort: { field: "price" }, limit: 50, html: "<script>",
      blocks: [
        { type: "image", field: "images.0", link: "href", aspect: "square", onclick: "x" },
        { type: "title", template: "{{brand}} {{name}}", link: "href" },
        { type: "price", field: "price", currency: "EUR", tone: "neon", label: "Prix" },
        { type: "text", field: "description", lines: 3 },
      ],
    });
    expect(display).toEqual({
      layout: "gallery", columns: 4, items: "products", group_by_url: true, sort: { field: "price", order: "asc" }, limit: 50,
      blocks: [
        { type: "image", field: "images.0", link: "href", aspect: "square" },
        { type: "title", template: "{{brand}} {{name}}", link: "href" },
        { type: "price", field: "price", currency: "EUR", tone: "neon", label: "Prix" },
        { type: "text", field: "description", lines: 3 },
      ],
    });
  });

  it("defaults to cards and accepts null to clear the display", () => {
    expect(parseSchedulerDisplay({ blocks: [{ type: "title", field: "name" }] })).toEqual({ layout: "cards", blocks: [{ type: "title", field: "name" }] });
    expect(parseSchedulerDisplay(null)).toBeNull();
  });

  it.each([
    ["a non-object", "cards", "un objet"],
    ["an unknown layout", { layout: "html", blocks: [{ type: "title", field: "t" }] }, "« layout »"],
    ["no blocks", { layout: "cards", blocks: [] }, "« blocks »"],
    ["too many blocks", { blocks: Array.from({ length: 21 }, () => ({ type: "text", field: "t" })) }, "20 blocs"],
    ["an unknown block type", { blocks: [{ type: "script", field: "t" }] }, "blocks[0].type"],
    ["a block without field nor template", { blocks: [{ type: "title" }] }, "soit field, soit template"],
    ["a block with both", { blocks: [{ type: "title", field: "t", template: "{{t}}" }] }, "soit field, soit template"],
    ["a template without placeholder", { blocks: [{ type: "text", template: "static" }] }, "{{chemin}}"],
    ["a template on an image", { blocks: [{ type: "image", template: "{{src}}" }] }, "template ne s’applique pas"],
    ["a malformed path", { blocks: [{ type: "text", field: "a..b" }] }, "chemin"],
    ["a bad currency", { blocks: [{ type: "price", field: "p", currency: "euro" }] }, "currency"],
    ["out-of-range columns", { columns: 5, blocks: [{ type: "text", field: "t" }] }, "« columns »"],
    ["out-of-range lines", { blocks: [{ type: "text", field: "t", lines: 0 }] }, "lines"],
    ["a bad sort order", { sort: { field: "p", order: "up" }, blocks: [{ type: "text", field: "t" }] }, "sort.order"],
    ["a non-boolean grouping", { group_by_url: "yes", blocks: [{ type: "text", field: "t" }] }, "group_by_url"],
  ])("refuses %s", (_name, value, message) => {
    const error = invalid(value);
    expect(error.status).toBe(400);
    expect(error.message).toContain(message);
  });
});

describe("chart display", () => {
  it("accepts a chart layout without blocks and trend blocks", () => {
    expect(parseSchedulerDisplay({ layout: "chart", chart: { field: "price", label: "Prix" } })).toEqual({ layout: "chart", chart: { field: "price", label: "Prix" }, blocks: [] });
    expect(parseSchedulerDisplay({ blocks: [{ type: "title", field: "name" }, { type: "trend", field: "price" }] })?.blocks[1]).toEqual({ type: "trend", field: "price" });
  });
  it("requires the plotted field", () => {
    expect(() => parseSchedulerDisplay({ layout: "chart" })).toThrow("« chart »");
    expect(() => parseSchedulerDisplay({ blocks: [{ type: "trend", template: "{{price}}" }] })).toThrow("template ne s’applique pas");
  });
});
