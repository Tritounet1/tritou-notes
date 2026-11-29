import type { TemplateBlock } from "./scraper";

// Mirrors api/src/utils/schedulerDisplay.ts (validated by the API).

export type DisplayLayout = "cards" | "gallery" | "list" | "table" | "chart";
export type DisplayTone = "neutral" | "indigo" | "neon" | "coral" | "danger";

export interface DisplayBlock {
  type: "image" | "title" | "text" | "link" | "badge" | "price" | "date" | "tags" | "trend";
  field?: string;
  template?: string;
  label?: string;
  link?: string;
  tone?: DisplayTone;
  currency?: string;
  lines?: number;
  aspect?: "square" | "landscape" | "portrait";
}

export interface SchedulerDisplay {
  layout: DisplayLayout;
  chart?: { field: string; label?: string; series?: string };
  columns?: number;
  items?: string;
  group_by_url?: boolean;
  sort?: { field: string; order: "asc" | "desc" };
  limit?: number;
  blocks: DisplayBlock[];
}

export interface HistoryPoint {
  at: string;
  items: { key: string; label: string; values: Record<string, number | null> }[];
}

/** One URL of a scheduler and its last good result. */
export interface SchedulerSource {
  instanceId: number;
  url: string;
  status: string;
  error: string | null;
  result: unknown;
  scraped_at: string | null;
  /** Plotted values of past runs (chart layout, trend blocks), oldest first. */
  history?: HistoryPoint[];
  scraper: { id: number; name: string; display_template: TemplateBlock[] | null } | null;
}

export interface SchedulerPreview {
  id: number;
  title: string;
  description: string | null;
  status: string;
  last_run_at: string | null;
  display: SchedulerDisplay | null;
  sources: SchedulerSource[];
}
