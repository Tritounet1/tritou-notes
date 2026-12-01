import { useState, type ReactNode } from "react";
import { monthGrid, monthLabel, WEEKDAYS } from "../../utils/calendar";
import { isoDay } from "../../utils/todos";

// A month calendar: items on their day, dragged to another day (or dropped from the list of
// undated items) call onMove. Used by to-do lists (due dates) and databases (a date column).

export interface CalendarItem {
  id: string;
  /** "YYYY-MM-DD", or null for the undated list. */
  day: string | null;
  content: ReactNode;
  /** Full text, shown on hover (days are narrow). */
  label?: string;
  tone?: string;
}

const DRAG = "application/x-tritou-calendar";

export const CalendarView = ({ items, readOnly, onMove, undatedLabel = "Sans date" }: { items: CalendarItem[]; readOnly?: boolean; onMove: (id: string, day: string) => void; undatedLabel?: string }) => {
  const today = isoDay(new Date());
  // Opens on the month with the next item, else this month.
  const [month, setMonth] = useState(() => {
    const first = items.map((item) => item.day).filter((day): day is string => Boolean(day) && day! >= today).sort()[0] ?? today;
    return { year: Number(first.slice(0, 4)), month: Number(first.slice(5, 7)) - 1 };
  });
  const [over, setOver] = useState<string | null>(null);
  const days = monthGrid(month.year, month.month);
  const byDay = new Map<string, CalendarItem[]>();
  for (const item of items) if (item.day) byDay.set(item.day, [...(byDay.get(item.day) ?? []), item]);
  const undated = items.filter((item) => !item.day);
  const shift = (delta: number) => setMonth(({ year, month: m }) => ({ year: m + delta < 0 ? year - 1 : m + delta > 11 ? year + 1 : year, month: (m + delta + 12) % 12 }));

  const chip = (item: CalendarItem) => (
    <li
      key={item.id}
      title={item.label}
      draggable={!readOnly}
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG, item.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      className={`truncate rounded-md px-1.5 py-0.5 text-[12px] leading-snug ${item.tone ?? "bg-indigo-tint text-indigo-ink"} ${readOnly ? "" : "cursor-grab"}`}
    >
      {item.content}
    </li>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h3 className="mr-auto font-display text-lg font-bold capitalize text-ink">{monthLabel(month.year, month.month)}</h3>
        <button type="button" onClick={() => shift(-1)} aria-label="Mois précédent" className="icon-btn">‹</button>
        <button type="button" onClick={() => setMonth({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 })} className="btn-secondary min-h-8 px-2.5 text-xs">Aujourd’hui</button>
        <button type="button" onClick={() => shift(1)} aria-label="Mois suivant" className="icon-btn">›</button>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[560px] grid-cols-7 overflow-hidden rounded-2xl border border-line">
          {WEEKDAYS.map((day) => (
            <div key={day} className="border-b border-line bg-paper-soft px-2 py-1.5 text-center text-[11px] font-medium uppercase tracking-wide text-muted">{day}</div>
          ))}
          {days.map((cell) => (
            <div
              key={cell.day}
              onDragOver={(event) => {
                if (readOnly || !event.dataTransfer.types.includes(DRAG)) return;
                event.preventDefault();
                setOver(cell.day);
              }}
              onDragLeave={() => setOver((current) => (current === cell.day ? null : current))}
              onDrop={(event) => {
                event.preventDefault();
                setOver(null);
                const id = event.dataTransfer.getData(DRAG);
                if (id) onMove(id, cell.day);
              }}
              className={`min-h-[92px] border-b border-r border-line-soft p-1.5 [&:nth-child(7n)]:border-r-0 ${cell.inMonth ? "bg-paper" : "bg-paper-soft/60"} ${over === cell.day ? "bg-indigo-tint/50" : ""}`}
            >
              <span className={`mb-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 font-mono text-[11px] ${cell.day === today ? "bg-ink font-bold text-neon" : cell.inMonth ? "text-ink-2" : "text-muted/60"}`}>{cell.date}</span>
              <ul className="flex flex-col gap-1">{(byDay.get(cell.day) ?? []).map(chip)}</ul>
            </div>
          ))}
        </div>
      </div>
      {undated.length > 0 && (
        <section className="flex flex-col gap-2">
          <h4 className="eyebrow">{undatedLabel} <span className="font-mono">· {undated.length}</span>{!readOnly && <span className="ml-1 normal-case tracking-normal">— glissez-les sur un jour</span>}</h4>
          <ul className="flex flex-wrap gap-1.5">{undated.map(chip)}</ul>
        </section>
      )}
    </div>
  );
};
