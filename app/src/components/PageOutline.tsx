import { useEffect, useState } from "react";
import type { OutlineEntry } from "../hooks/useHeadings";

// Table of contents of a text page (headings from useHeadings), with the heading being read
// highlighted. Used as a block (/sommaire) and in the page's margin.

/** The heading currently at the top of the screen. */
const useCurrent = (headings: OutlineEntry[]) => {
  const [current, setCurrent] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!headings.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setCurrent(visible[0].target as HTMLElement);
      },
      { rootMargin: "0px 0px -70% 0px" },
    );
    headings.forEach((heading) => observer.observe(heading.element));
    return () => observer.disconnect();
  }, [headings]);
  return current;
};

export const OutlineList = ({ headings, compact = false }: { headings: OutlineEntry[]; compact?: boolean }) => {
  const current = useCurrent(headings);
  const top = Math.min(...headings.map((heading) => heading.level));
  return (
    <ol className="flex flex-col gap-0.5">
      {headings.map((heading, index) => (
        <li key={index} style={{ paddingLeft: `${(heading.level - top) * (compact ? 10 : 16)}px` }}>
          <button
            type="button"
            onClick={() => heading.element.scrollIntoView({ behavior: "smooth", block: "start" })}
            className={`w-full cursor-pointer truncate rounded-md px-2 py-1 text-left transition hover:bg-chip hover:text-ink ${compact ? "text-xs" : "text-sm"} ${current === heading.element ? "font-semibold text-ink" : "text-muted"}`}
          >
            {heading.text}
          </button>
        </li>
      ))}
    </ol>
  );
};
