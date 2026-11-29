/** Lines of a pasted text, without list markers ("- ", "* ", "1. ", "[ ] "…). */
export const pastedLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*+•]|\d+[.)])?\s*(?:\[[ xX]?\]\s*)?/, "").trim())
    .filter(Boolean);
