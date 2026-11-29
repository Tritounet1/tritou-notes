import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../api";
import { fetchOnce, prefetch } from "./prefetch";
import { preloadable } from "./preloadable";

afterEach(() => vi.unstubAllGlobals());

describe("apiFetch", () => {
  it("declares JSON only for requests with a body (a GET needs no CORS preflight)", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    await apiFetch("/api/documents");
    expect((fetch.mock.calls[0][1].headers as Headers).has("Content-Type")).toBe(false);
    await apiFetch("/api/documents", { method: "POST", body: JSON.stringify({}) });
    expect((fetch.mock.calls[1][1].headers as Headers).get("Content-Type")).toBe("application/json");
    await apiFetch("/upload", { method: "POST", body: new FormData() });
    expect((fetch.mock.calls[2][1].headers as Headers).has("Content-Type")).toBe(false);
  });
});

describe("prefetch", () => {
  it("hands a prefetched response over once, then fetches again", async () => {
    const fetch = vi.fn().mockImplementation(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    prefetch("/api/documents/1");
    prefetch("/api/documents/1");
    expect(fetch).toHaveBeenCalledTimes(1);
    await fetchOnce("/api/documents/1");
    expect(fetch).toHaveBeenCalledTimes(1);
    await fetchOnce("/api/documents/1");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("preloadable", () => {
  it("shows its fallback, then the component once loaded, and renders directly afterwards", async () => {
    let resolve!: (module: { Hello: (props: { name: string }) => React.ReactNode }) => void;
    const load = vi.fn(() => new Promise<{ Hello: (props: { name: string }) => React.ReactNode }>((r) => (resolve = r)));
    const Hello = preloadable(load, (module) => module.Hello, "…");
    const { unmount } = render(<Hello name="Ada" />);
    expect(screen.getByText("…")).toBeTruthy();
    await act(async () => resolve({ Hello: ({ name }) => <p>Bonjour {name}</p> }));
    expect(screen.getByText("Bonjour Ada")).toBeTruthy();
    unmount();
    render(<Hello name="Bob" />);
    expect(screen.getByText("Bonjour Bob")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });
});
