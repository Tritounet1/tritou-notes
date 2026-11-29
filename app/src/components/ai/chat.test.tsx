import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { appRoute } from "./appRoutes";
import { ChatMarkdown } from "./ChatMarkdown";
import { ConversationList } from "./ConversationList";

describe("appRoute", () => {
  it("recognises the app's screens, relative or on this site", () => {
    expect(appRoute("/document/6", "https://notes.example")).toEqual({ path: "/document/6", kind: "page" });
    expect(appRoute("https://notes.example/scraping-scheduler/2/", "https://notes.example")).toEqual({ path: "/scraping-scheduler/2", kind: "scheduler" });
    expect(appRoute("/settings?tab=mcp", "https://notes.example")).toEqual({ path: "/settings?tab=mcp", kind: "settings" });
    expect(appRoute("/instances", "https://notes.example")?.kind).toBe("section");
  });
  it("leaves other links alone", () => {
    expect(appRoute("https://other.example/document/6", "https://notes.example")).toBeNull();
    expect(appRoute("/api/documents/6", "https://notes.example")).toBeNull();
    expect(appRoute("/document/abc", "https://notes.example")).toBeNull();
    expect(appRoute("/settings?tab=../x", "https://notes.example")).toBeNull();
    expect(appRoute(undefined)).toBeNull();
  });
});

describe("ChatMarkdown", () => {
  it("turns app links into in-app navigation and keeps external links in a new tab", () => {
    render(
      <MemoryRouter>
        <ChatMarkdown text="Voir [Suivi prix](/document/6) et [le site](https://example.com)." />
      </MemoryRouter>,
    );
    const app = screen.getByRole("link", { name: "Suivi prix" });
    expect(app.getAttribute("href")).toBe("/document/6");
    expect(app.getAttribute("target")).toBeNull();
    expect(screen.getByRole("link", { name: "le site" }).getAttribute("target")).toBe("_blank");
  });
});

describe("ConversationList", () => {
  const now = Date.now();
  const conversations = [
    { id: 1, title: "Prix Apple Watch", documentId: null, updated_at: new Date(now).toISOString() },
    { id: 2, title: "Résumé réunion", documentId: null, updated_at: new Date(now - 3 * 86_400_000).toISOString() },
    { id: 3, title: "Vieux sujet", documentId: null, updated_at: new Date(now - 90 * 86_400_000).toISOString() },
  ];
  const setup = () => {
    const handlers = { onSelect: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() };
    render(<ConversationList conversations={conversations} activeId={1} {...handlers} />);
    return handlers;
  };

  it("groups conversations by date and filters them without accents", () => {
    setup();
    expect(screen.getByText("Aujourd’hui")).toBeTruthy();
    expect(screen.getByText("7 derniers jours")).toBeTruthy();
    expect(screen.getByText("Plus ancien")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Rechercher…"), { target: { value: "resume" } });
    expect(screen.queryByText("Prix Apple Watch")).toBeNull();
    expect(screen.getByText("Résumé réunion")).toBeTruthy();
  });

  it("selects, renames and deletes", () => {
    const handlers = setup();
    fireEvent.click(screen.getByText("Résumé réunion"));
    expect(handlers.onSelect).toHaveBeenCalledWith(2);
    fireEvent.click(screen.getByRole("button", { name: "Renommer « Vieux sujet »" }));
    const input = screen.getByRole("textbox", { name: "Nouveau titre" });
    fireEvent.change(input, { target: { value: "Sujet archivé" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(handlers.onRename).toHaveBeenCalledWith(3, "Sujet archivé");
    fireEvent.click(screen.getByRole("button", { name: "Supprimer « Prix Apple Watch »" }));
    expect(handlers.onDelete).toHaveBeenCalledWith(1);
  });
});
