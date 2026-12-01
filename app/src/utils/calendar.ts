import { isoDay } from "./todos";

/** The days shown for a month, Monday first: whole weeks around it (35 or 42 days). */
export const monthGrid = (year: number, month: number) => {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
  const last = new Date(year, month + 1, 0);
  const days = Math.ceil(((first.getDay() + 6) % 7 + last.getDate()) / 7) * 7;
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    return { day: isoDay(date), date: date.getDate(), inMonth: date.getMonth() === month };
  });
};

export const WEEKDAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];

export const monthLabel = (year: number, month: number) => new Date(year, month, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });

/** A due date moved to another day, keeping its time ("2026-12-01T18:00" → "2026-12-05T18:00"). */
export const moveDue = (due: string | undefined, day: string) => (due && due.length > 10 ? `${day}${due.slice(10)}` : day);
