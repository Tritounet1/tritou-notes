import { describe, expect, it } from "vitest";
import { readShared } from "./share";

describe("readShared", () => {
  it("takes the link out of the text when the app put it there", () => {
    expect(readShared({ title: "Vidéo", text: "Regarde ça https://youtu.be/abc123, top" })).toEqual({ url: "https://youtu.be/abc123", text: "Regarde ça , top", title: "Vidéo" });
  });
  it("keeps the url, drops text that repeats it or the title", () => {
    expect(readShared({ url: "https://a.fr", text: "https://a.fr", title: "A" })).toEqual({ url: "https://a.fr", text: "", title: "A" });
    expect(readShared({ title: "Note", text: "Note" })).toEqual({ url: "", text: "", title: "Note" });
    expect(readShared({ text: "Juste du texte" })).toEqual({ url: "", text: "Juste du texte", title: "" });
  });
});
