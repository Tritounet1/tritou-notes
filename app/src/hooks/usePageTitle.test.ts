import { describe, expect, it } from "vitest";
import { pageTitle } from "./usePageTitle";

describe("pageTitle", () => {
  it("joins the known parts with the app name", () => {
    expect(pageTitle("TODO Sostag")).toBe("TODO Sostag · Tritou Notes");
    expect(pageTitle("Ma question", "Assistant IA")).toBe("Ma question · Assistant IA · Tritou Notes");
    expect(pageTitle(null, " ", "Assistant IA")).toBe("Assistant IA · Tritou Notes");
  });
});
