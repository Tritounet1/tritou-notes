import type { TemplateBlock } from "./scraper";

// Mirrors api/src/utils/schedulerDisplay.ts (validated by the API).

export type DisplayLayout = "cards" | "gallery" | "list" | "table";
export type DisplayTone = "neutral" | "indigo" | "neon" | "coral" | "danger";

export interface DisplayBlock {
  type: "image" | "title" | "text" | "link" | "badge" | "price" | "date" | "tags";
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
  columns?: number;
  items?: string;
  group_by_url?: boolean;
  sort?: { field: string; order: "asc" | "desc" };
  limit?: number;
  blocks: DisplayBlock[];
}

/** One URL of a scheduler and its last good result. */
export interface SchedulerSource {
  instanceId: number;
  url: string;
  status: string;
  error: string | null;
  result: unknown;
  scraped_at: string | null;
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
