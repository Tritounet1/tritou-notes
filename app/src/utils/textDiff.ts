import { cellText, parseDatabase } from "./database";

// ---- Block diff (paragraphs, lists, tables…), for the history view ----

export type BlockChange =
  | { type: "same" | "removed" | "added"; text: string }
  | { type: "changed"; before: string; after: string };

/** Blocks of a Markdown text: what is separated by blank lines. */
export const splitBlocks = (text: string) =>
  text
    .replace(/\r/g, "")
    .split(/\n[ \t]*\n+/)
    .map((block) => block.replace(/\s+$/, ""))
    .filter((block) => block.trim());

/** Longest common subsequence alignment of two lists. */
const align = <T,>(a: T[], b: T[], equal: (x: T, y: T) => boolean) => {
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) table[i][j] = equal(a[i], b[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const ops: { type: "same" | "removed" | "added"; value: T }[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && equal(a[i], b[j])) {
      ops.push({ type: "same", value: a[i] });
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || table[i][j + 1] > table[i + 1][j])) {
      ops.push({ type: "added", value: b[j++] });
    } else {
      ops.push({ type: "removed", value: a[i++] });
    }
  }
  return ops;
};

const words = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2));

/** Share of words two blocks have in common (0 to 1). */
const similarity = (a: string, b: string) => {
  const [x, y] = [words(a), words(b)];
  if (!x.size || !y.size) return a.trim() === b.trim() ? 1 : 0;
  let common = 0;
  x.forEach((word) => y.has(word) && common++);
  return common / Math.max(x.size, y.size);
};

/**
 * Block changes from `before` to `after`. Between two unchanged blocks, a removed block and an
 * added one that look alike (half their words in common) are one change; others stay apart.
 */
export const diffBlocks = (before: string, after: string): BlockChange[] => {
  const ops = align(splitBlocks(before), splitBlocks(after), (x, y) => x === y);
  const changes: BlockChange[] = [];
  for (let k = 0; k < ops.length; ) {
    if (ops[k].type === "same") {
      changes.push({ type: "same", text: ops[k++].value });
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    for (; k < ops.length && ops[k].type !== "same"; k++) (ops[k].type === "removed" ? removed : added).push(ops[k].value);
    // Pairs keep the order of both sides.
    let next = 0;
    for (const block of removed) {
      let match = -1;
      for (let a = next; a < added.length; a++) {
        if (similarity(block, added[a]) >= 0.5) {
          match = a;
          break;
        }
      }
      if (match < 0) {
        changes.push({ type: "removed", text: block });
        continue;
      }
      for (; next < match; next++) changes.push({ type: "added", text: added[next] });
      changes.push({ type: "changed", before: block, after: added[match] });
      next = match + 1;
    }
    for (; next < added.length; next++) changes.push({ type: "added", text: added[next] });
  }
  return changes;
};

/** Word-level changes inside a changed block (whole block when it is too long to align). */
export const diffWords = (before: string, after: string): { type: "same" | "removed" | "added"; text: string }[] => {
  const a = before.split(/(\s+)/);
  const b = after.split(/(\s+)/);
  if (a.length * b.length > 200_000) return [{ type: "removed", text: before }, { type: "added", text: after }];
  const merged: { type: "same" | "removed" | "added"; text: string }[] = [];
  for (const op of align(a, b, (x, y) => x === y)) {
    const last = merged[merged.length - 1];
    if (last && last.type === op.type) last.text += op.value;
    else merged.push({ type: op.type, text: op.value });
  }
  return merged;
};

/**
 * The text `after` with one block of `before` put back: change `index` of diffBlocks(before,
 * after) — a removed block is inserted where it was, a changed one gets its former content.
 */
export const restoreBlock = (before: string, after: string, index: number) => {
  const blocks = diffBlocks(before, after).flatMap((change, k): string[] => {
    if (change.type === "changed") return [k === index ? change.before : change.after];
    if (change.type === "removed") return k === index ? [change.text] : [];
    return [change.text];
  });
  return blocks.join("\n\n") + "\n";
};

/** A version as readable text: to-do lists as checklists, spreadsheets as cells. */
export const readableVersion = (type: string, text: string) => {
  if (type === "TODO") {
    try {
      const todos: { title?: string; description?: string; completed?: boolean; due?: string; parentId?: string }[] = JSON.parse(text || "{}").todos ?? [];
      return todos
        .map((todo) => `${todo.parentId ? "  " : ""}- [${todo.completed ? "x" : " "}] ${todo.title ?? ""}${todo.due ? ` (échéance ${todo.due.replace("T", " ")})` : ""}${todo.description ? `\n    ${todo.description}` : ""}`)
        .join("\n\n");
    } catch {
      return text;
    }
  }
  if (type === "DATABASE") {
    const db = parseDatabase(text);
    return db.rows.map((row) => db.columns.map((column) => `${column.name} : ${cellText(row.cells[column.id])}`).join("\n")).join("\n\n");
  }
  if (type === "EXCEL") {
    try {
      const cells: Record<string, { value?: string; formula?: string }> = JSON.parse(text || "{}");
      return Object.entries(cells)
        .filter(([key]) => /^[A-Z]+\d+$/.test(key))
        .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
        .map(([key, cell]) => `${key} : ${cell.formula || cell.value || ""}`)
        .join("\n\n");
    } catch {
      return text;
    }
  }
  return text;
};
