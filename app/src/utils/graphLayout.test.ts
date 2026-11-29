import { describe, expect, it } from "vitest";
import { layoutGraph } from "./graphLayout";

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("graph layout", () => {
  it("places linked pages closer than unlinked ones, the same way every time", () => {
    const ids = [1, 2, 3, 4, 5, 6];
    const edges = [{ source: 1, target: 2 }, { source: 2, target: 3 }, { source: 4, target: 5 }];
    const positions = layoutGraph(ids, edges);
    expect(distance(positions.get(1)!, positions.get(2)!)).toBeLessThan(distance(positions.get(1)!, positions.get(5)!));
    expect(layoutGraph(ids, edges).get(3)).toEqual(positions.get(3));
    for (const point of positions.values()) expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
  });

  it("ignores links to unknown pages", () => {
    expect(layoutGraph([1], [{ source: 1, target: 9 }]).size).toBe(1);
  });
});
