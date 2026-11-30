import { describe, expect, it } from "vitest";
import { dispositionFileName } from "./download";

describe("dispositionFileName", () => {
  it("reads the file name of the header, or falls back", () => {
    expect(dispositionFileName('attachment; filename="scrapers.json"', "x.json")).toBe("scrapers.json");
    expect(dispositionFileName(null, "x.json")).toBe("x.json");
  });
});
