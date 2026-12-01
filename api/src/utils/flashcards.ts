// Spaced repetition (SM-2, like Anki): after each review a card's next date depends on how
// well it was remembered. "again" brings it back in 10 minutes, the others in days that grow.

export const GRADES = ["again", "hard", "good", "easy"] as const;
export type Grade = (typeof GRADES)[number];

export interface CardState {
  interval: number;
  ease: number;
  reps: number;
  lapses: number;
}

const DAY = 24 * 60 * 60 * 1000;

export const schedule = (card: CardState, grade: Grade, now = new Date()): CardState & { due: Date } => {
  if (grade === "again") {
    return { interval: 0, ease: Math.max(1.3, card.ease - 0.2), reps: 0, lapses: card.lapses + 1, due: new Date(now.getTime() + 10 * 60 * 1000) };
  }
  let interval: number;
  let ease = card.ease;
  if (grade === "hard") {
    interval = Math.max(1, Math.round(card.interval * 1.2));
    ease = Math.max(1.3, ease - 0.15);
  } else if (grade === "good") {
    interval = card.reps === 0 ? 1 : card.reps === 1 ? 3 : Math.round(card.interval * ease);
  } else {
    interval = card.reps === 0 ? 4 : Math.round(Math.max(card.interval, 1) * ease * 1.3);
    ease += 0.15;
  }
  interval = Math.min(Math.max(interval, 1), 3650);
  return { interval, ease: Math.round(ease * 100) / 100, reps: card.reps + 1, lapses: card.lapses, due: new Date(now.getTime() + interval * DAY) };
};

/** "10 min", "1 j", "3 j", "2 mois": when a card comes back for each answer. */
export const nextIntervals = (card: CardState) =>
  Object.fromEntries(GRADES.map((grade) => {
    const { interval } = schedule(card, grade);
    return [grade, grade === "again" ? "10 min" : interval < 31 ? `${interval} j` : interval < 365 ? `${Math.round(interval / 30)} mois` : `${Math.round(interval / 365)} an${interval >= 730 ? "s" : ""}`];
  })) as Record<Grade, string>;

/** Cards read from a model's answer: a JSON array of { question, answer } (or a fenced one). */
export const parseCards = (text: string) => {
  const json = /\[[\s\S]*\]/.exec(text.replace(/```(?:json)?/g, ""))?.[0];
  if (!json) return [];
  try {
    const list = JSON.parse(json);
    return (Array.isArray(list) ? list : [])
      .filter((card): card is { question: string; answer: string } => typeof card?.question === "string" && typeof card?.answer === "string")
      .map((card) => ({ question: card.question.trim().slice(0, 1000), answer: card.answer.trim().slice(0, 4000) }))
      .filter((card) => card.question && card.answer);
  } catch {
    return [];
  }
};
