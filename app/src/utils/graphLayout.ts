// A small force-directed layout (no dependency): nodes repel each other, links pull their two
// ends together, a weak pull keeps everything around the centre.

export interface GraphNode {
  id: number;
  x: number;
  y: number;
}

export interface GraphEdge {
  source: number;
  target: number;
}

/** Positions for `ids` (deterministic: same graph, same picture). */
export const layoutGraph = (ids: number[], edges: GraphEdge[], { iterations = 300, size = 1000 } = {}): Map<number, { x: number; y: number }> => {
  const count = ids.length;
  const nodes = ids.map((id, index) => {
    // Start on a spiral: no random positions.
    const angle = index * 2.399963;
    const radius = (size / 3) * Math.sqrt((index + 0.5) / Math.max(count, 1));
    return { id, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, vx: 0, vy: 0 };
  });
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const links = edges.map((edge) => [index.get(edge.source), index.get(edge.target)]).filter((link): link is [number, number] => link[0] !== undefined && link[1] !== undefined);
  const ideal = Math.max(40, size / Math.sqrt(Math.max(count, 1)) / 1.6);

  for (let step = 0; step < iterations; step++) {
    const cooling = 1 - step / iterations;
    // Repulsion (all pairs: fine for a few hundred pages).
    for (let a = 0; a < count; a++) {
      for (let b = a + 1; b < count; b++) {
        const dx = nodes[a].x - nodes[b].x || 0.01;
        const dy = nodes[a].y - nodes[b].y || 0.01;
        const distance2 = Math.max(dx * dx + dy * dy, 1);
        const force = (ideal * ideal) / distance2;
        nodes[a].vx += dx * force * 0.05;
        nodes[a].vy += dy * force * 0.05;
        nodes[b].vx -= dx * force * 0.05;
        nodes[b].vy -= dy * force * 0.05;
      }
    }
    // Springs along links.
    for (const [a, b] of links) {
      const dx = nodes[b].x - nodes[a].x;
      const dy = nodes[b].y - nodes[a].y;
      const distance = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const force = ((distance - ideal) / distance) * 0.08;
      nodes[a].vx += dx * force;
      nodes[a].vy += dy * force;
      nodes[b].vx -= dx * force;
      nodes[b].vy -= dy * force;
    }
    for (const node of nodes) {
      // Gravity towards the centre, then a damped, cooling move.
      node.vx -= node.x * 0.01;
      node.vy -= node.y * 0.01;
      const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy);
      const limit = 30 * cooling + 1;
      if (speed > limit) {
        node.vx = (node.vx / speed) * limit;
        node.vy = (node.vy / speed) * limit;
      }
      node.x += node.vx;
      node.y += node.vy;
      node.vx *= 0.6;
      node.vy *= 0.6;
    }
  }
  return new Map(nodes.map((node) => [node.id, { x: node.x, y: node.y }]));
};

/** Scales and centres positions into a width × height box (keeping proportions). */
export const fitPositions = (positions: Map<number, { x: number; y: number }>, width: number, height: number) => {
  const points = [...positions.values()];
  if (!points.length) return positions;
  const [minX, maxX] = [Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x))];
  const [minY, maxY] = [Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y))];
  const scale = Math.min(width / Math.max(maxX - minX, 1), height / Math.max(maxY - minY, 1), 3);
  const [cx, cy] = [(minX + maxX) / 2, (minY + maxY) / 2];
  return new Map([...positions].map(([id, p]) => [id, { x: (p.x - cx) * scale, y: (p.y - cy) * scale }]));
};
