import { addDays, isoDay, type TodoPriority } from "./todos";

// Quick add: "Appeler le garage demain !" → title, due date and priority read from the text.
// "aujourd'hui", "demain", "après-demain", a weekday ("lundi") or "12/12" set the due date;
// "!" (or "!!") marks it high priority.

const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

export const parseQuickTask = (input: string, now = new Date()) => {
  let text = ` ${input.trim()} `;
  let due: string | undefined;
  let priority: TodoPriority | undefined;
  const today = isoDay(now);
  const take = (pattern: RegExp, value: () => string | undefined) => {
    if (due || !pattern.test(text)) return;
    due = value();
    text = text.replace(pattern, " ");
  };
  take(/\s(aujourd['’]hui|auj)\s/i, () => today);
  take(/\sapr[eè]s[- ]demain\s/i, () => addDays(today, 2));
  take(/\sdemain\s/i, () => addDays(today, 1));
  for (const [index, day] of WEEKDAYS.entries()) {
    take(new RegExp(`\\s(${day})\\s`, "i"), () => addDays(today, ((index - now.getDay() + 7) % 7) || 7));
  }
  take(/\s(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s/, () => {
    const [, d, m, y] = / (\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))? /.exec(text) ?? [];
    const year = y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : now.getFullYear();
    const candidate = `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    // A date without a year that is already past means next year.
    return !y && candidate < today ? `${year + 1}${candidate.slice(4)}` : candidate;
  });
  if (/\s!{1,3}\s|\s!{1,3}$/.test(`${text} `)) {
    priority = "high";
    text = text.replace(/\s!{1,3}(?=\s|$)/g, " ");
  }
  return { title: text.replace(/\s+/g, " ").trim(), due, priority };
};
