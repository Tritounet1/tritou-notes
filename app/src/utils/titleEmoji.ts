// "🎸 Guitare (musique)" → { emoji: "🎸", rest: "Guitare (musique)" } (pages imported with the
// emoji in their title instead of as their icon). Null when the title does not start with one.
const LEADING_EMOJI = /^\s*(\p{Extended_Pictographic}(?:️|⃣|[\u{1F3FB}-\u{1F3FF}]|‍\p{Extended_Pictographic}️?)*)\s*/u;

export const splitTitleEmoji = (title: string) => {
  const match = LEADING_EMOJI.exec(title);
  if (!match) return null;
  const rest = title.slice(match[0].length).trim();
  return rest ? { emoji: match[1], rest } : null;
};
