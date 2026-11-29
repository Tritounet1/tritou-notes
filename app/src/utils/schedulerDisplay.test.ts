import { describe, expect, it } from "vitest";
import type { SchedulerSource } from "../types/schedulerDisplay";
import { blockText, changePercent, displayFromTemplate, seriesOf, formatPrice, groupItems, guessDisplay, imageUrl, itemsOf, safeUrl, tagsOf, toNumber, valueAt } from "./schedulerDisplay";

const source = (url: string, result: unknown): SchedulerSource => ({ instanceId: 1, url, status: "FINISHED", error: null, result, scraped_at: null, scraper: null });

describe("scheduler display data", () => {
  it("reads dotted paths through objects and arrays", () => {
    const data = { seller: { name: "Shop" }, images: ["a.png", "b.png"] };
    expect(valueAt(data, "seller.name")).toBe("Shop");
    expect(valueAt(data, "images.1")).toBe("b.png");
    expect(valueAt(data, "seller.missing.deep")).toBeUndefined();
  });

  it("reads items from array results spread by the worker, nested lists and single objects", () => {
    const spread = { url: "https://shop.example/", 0: { title: "A" }, 1: { title: "B" } };
    expect(itemsOf(spread, "https://shop.example/")).toEqual([
      { title: "A", _url: "https://shop.example/", _key: "https://shop.example/#A" },
      { title: "B", _url: "https://shop.example/", _key: "https://shop.example/#B" },
    ]);
    expect(itemsOf({ products: [{ title: "C", url: "/c" }, "plain"] }, "https://x.example/", "products")).toEqual([
      { title: "C", url: "/c", _url: "https://x.example/", _key: "https://x.example/#/c" },
      { value: "plain", _url: "https://x.example/", _key: "https://x.example/#1" },
    ]);
    expect(itemsOf({ title: "D" }, "https://x.example/")).toMatchObject([{ title: "D", _url: "https://x.example/" }]);
    expect(itemsOf({ title: "D" }, "https://x.example/", "missing")).toEqual([]);
  });

  it("keeps only http(s) URLs and resolves relative ones against the scraped page", () => {
    expect(safeUrl("/p/1", "https://shop.example/list")).toBe("https://shop.example/p/1");
    expect(safeUrl("javascript:alert(1)", "https://shop.example/")).toBeNull();
    expect(safeUrl("data:text/html,x", "https://shop.example/", true)).toBeNull();
    expect(imageUrl(["//cdn.example/a.jpg 1x", "b.jpg"], "https://shop.example/")).toBe("https://cdn.example/a.jpg");
    expect(imageUrl({ src: "img.png" }, "https://shop.example/dir/")).toBe("https://shop.example/dir/img.png");
    expect(imageUrl("data:image/png;base64,AAAA", "https://shop.example/")).toBe("data:image/png;base64,AAAA");
  });

  it("fills templates and formats prices, numbers and tags", () => {
    const item = { city: "Lyon", surface: 42, empty: "", _url: "https://x.example/" };
    expect(blockText({ type: "text", template: "{{city}} · {{ surface }} m²" }, item)).toBe("Lyon · 42 m²");
    expect(blockText({ type: "text", template: "{{empty}}{{missing}}" }, item)).toBe("");
    expect(formatPrice(12.5, "EUR")).toMatch(/12,50\s€/);
    expect(formatPrice("1 299,90 € TTC", "EUR")).toBe("1 299,90 € TTC");
    expect(toNumber("1 299,90 €")).toBe(1299.9);
    expect(toNumber("$1,299.90")).toBe(1299.9);
    expect(toNumber("n/a")).toBeNaN();
    expect(tagsOf("neuf, promo ,")).toEqual(["neuf", "promo"]);
  });

  it("merges or groups URLs, sorts numerically with missing values last, and skips failed URLs", () => {
    const sources = [source("https://a.example/", [{ t: "x", p: "20 €" }, { t: "y" }]), source("https://b.example/", { 0: { t: "z", p: "3 €" } }), source("https://c.example/", null)];
    const merged = groupItems(sources, { layout: "cards", blocks: [], sort: { field: "p", order: "asc" } });
    expect(merged).toHaveLength(1);
    expect(merged[0].items.map((item) => item.t)).toEqual(["z", "x", "y"]);
    const desc = groupItems(sources, { layout: "cards", blocks: [], sort: { field: "p", order: "desc" } });
    expect(desc[0].items.map((item) => item.t)).toEqual(["x", "z", "y"]);
    expect(groupItems(sources, { layout: "cards", blocks: [], group_by_url: true }).map((group) => group.url)).toEqual(["https://a.example/", "https://b.example/"]);
  });

  it("falls back to the scraper template, then to a guess from the data", () => {
    expect(displayFromTemplate([{ id: "1", type: "link", field: "url", label: "Voir" }])).toEqual({ layout: "cards", blocks: [{ type: "link", field: "url", label: "Voir" }] });
    expect(displayFromTemplate([])).toBeNull();
    const cards = guessDisplay([{ name: "Lampe", image: "a.png", prix: "10", url: "https://x/", _url: "https://x/" }]);
    expect(cards.layout).toBe("cards");
    expect(cards.blocks.map((block) => block.type)).toEqual(["image", "title", "price"]);
    expect(cards.blocks[0].link).toBe("url");
    const table = guessDisplay([{ temperature: 12, ville: "Lyon", _url: "https://x/" }]);
    expect(table).toEqual({ layout: "table", blocks: [{ type: "text", field: "temperature", label: "temperature" }, { type: "text", field: "ville", label: "ville" }] });
  });
});

describe("history series", () => {
  const history = (at: string, price: number | null) => ({ at, items: [{ key: "u#Lampe", label: "Lampe", values: { price } }] });
  it("builds one series per item across runs and URLs, sorted by time, without missing values", () => {
    const sources: SchedulerSource[] = [{ ...source("https://a.example/", null), history: [history("2026-11-02", 40), history("2026-11-01", 50), history("2026-11-03", null)] }];
    expect(seriesOf(sources, "price")).toEqual([{ key: "u#Lampe", label: "Lampe", points: [{ t: Date.parse("2026-11-01"), v: 50 }, { t: Date.parse("2026-11-02"), v: 40 }] }]);
    expect(seriesOf(sources, "other")).toEqual([]);
  });
  it("computes the change since the first point", () => {
    expect(changePercent([{ v: 50 }, { v: 40 }])).toBe(-20);
    expect(changePercent([{ v: 0 }, { v: 4 }])).toBeNull();
    expect(changePercent([{ v: 3 }])).toBeNull();
  });
});
