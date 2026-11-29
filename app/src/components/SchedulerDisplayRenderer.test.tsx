import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SchedulerDisplay, SchedulerSource } from "../types/schedulerDisplay";
import { SchedulerDisplayRenderer } from "./SchedulerDisplayRenderer";

const source = (result: unknown, url = "https://shop.example/list"): SchedulerSource => ({ instanceId: 1, url, status: "FINISHED", error: null, result, scraped_at: null, scraper: null });

const products = Array.from({ length: 30 }, (_, index) => ({ title: `Produit ${index}`, image: `/img/${index}.jpg`, href: `/p/${index}`, price: 10 + index }));

const cards: SchedulerDisplay = {
  layout: "cards",
  blocks: [
    { type: "image", field: "image", link: "href" },
    { type: "title", field: "title", link: "href" },
    { type: "price", field: "price", currency: "EUR" },
  ],
};

describe("SchedulerDisplayRenderer", () => {
  it("renders cards with resolved images and links, a page at a time", () => {
    const { container } = render(<SchedulerDisplayRenderer display={cards} sources={[source(products)]} />);
    expect(container.querySelectorAll("article")).toHaveLength(24);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://shop.example/img/0.jpg");
    expect(screen.getByRole("link", { name: "Produit 0" }).getAttribute("href")).toBe("https://shop.example/p/0");
    expect(screen.getByText(/10,00\s€/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Afficher plus (6)" }));
    expect(container.querySelectorAll("article")).toHaveLength(30);
  });

  it("respects the limit and never renders unsafe links", () => {
    const items = [{ title: "Piège", href: "javascript:alert(1)" }, { title: "Autre", href: "https://ok.example/" }];
    const { container } = render(<SchedulerDisplayRenderer display={{ layout: "list", limit: 1, blocks: [{ type: "title", field: "title", link: "href" }] }} sources={[source(items)]} />);
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(screen.getByText("Piège").tagName).toBe("H3");
    expect(container.querySelector("a")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders a table with headers and one section per URL", () => {
    const display: SchedulerDisplay = { layout: "table", group_by_url: true, blocks: [{ type: "text", field: "ville", label: "Ville" }, { type: "badge", template: "{{temp}} °C", tone: "coral" }] };
    render(<SchedulerDisplayRenderer display={display} sources={[source({ ville: "Lyon", temp: 12 }, "https://meteo.example/lyon"), source({ ville: "Nice", temp: 18 }, "https://meteo.example/nice")]} />);
    expect(screen.getAllByRole("columnheader", { name: "Ville" })).toHaveLength(2);
    expect(screen.getByText("18 °C")).toBeTruthy();
    expect(screen.getByRole("link", { name: "meteo.example/lyon" })).toBeTruthy();
  });
});

describe("history chart", () => {
  const history = [1, 2, 3].map((day) => ({
    at: `2026-11-0${day}T10:00:00Z`,
    items: [{ key: "a", label: "Lyon", values: { t: 5 + day } }, { key: "b", label: "Nice", values: { t: 12 - day } }],
  }));
  it("draws one line per item with a legend, and offers a table of the values", () => {
    const { container } = render(<SchedulerDisplayRenderer display={{ layout: "chart", chart: { field: "t", label: "Température" }, blocks: [] }} sources={[{ ...source({}), history }]} />);
    expect(container.querySelectorAll("polyline")).toHaveLength(2);
    expect(screen.getByRole("list", { name: "Légende" }).textContent).toBe("LyonNice");
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("3 relevés");
    fireEvent.click(screen.getByRole("button", { name: "Tableau" }));
    expect(screen.getAllByRole("row")).toHaveLength(4);
    expect(screen.getByRole("columnheader", { name: "Nice" })).toBeTruthy();
  });
  it("shows a trend with its change in cards", () => {
    const sources = [{ ...source([{ title: "Lyon" }], "https://m.example/"), history: history.map((point) => ({ ...point, items: [{ ...point.items[0], key: "https://m.example/#Lyon" }] })) }];
    render(<SchedulerDisplayRenderer display={{ layout: "cards", blocks: [{ type: "title", field: "title" }, { type: "trend", field: "t" }] }} sources={sources} />);
    expect(screen.getByText(/\+33,3/)).toBeTruthy();
  });
});
