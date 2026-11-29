import type { TemplateBlock } from "../types/scraper";
import type { DisplayBlock, SchedulerDisplay, SchedulerSource } from "../types/schedulerDisplay";

// Turns scheduler results into the items a display renders. Scraped data is untrusted: values
// are only ever rendered as text, and URLs are kept only when they resolve to http(s).

/** `_url`: the scraped page; `_key`: the item's identity across runs (history, trends). */
export type DisplayItem = Record<string, unknown> & { _url: string; _key?: string };

interface DisplayGroup {
  url: string;
  items: DisplayItem[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The value at a dotted path ("seller.name", "images.0"). */
export const valueAt = (data: unknown, path: string): unknown => {
  let current = data;
  for (const segment of path.split(".")) {
    if (Array.isArray(current) && /^\d+$/.test(segment)) current = current[Number(segment)];
    else if (isObject(current)) current = current[segment];
    else return undefined;
  }
  return current;
};

/**
 * The items of one result. The worker stores `{ url, ...result }`, so an array result arrives as
 * `{ url, 0: {...}, 1: {...} }`: numeric keys are read back as the array.
 */
export const itemsOf = (result: unknown, url: string, itemsPath?: string): DisplayItem[] => {
  let base = itemsPath ? valueAt(result, itemsPath) : result;
  if (!itemsPath && isObject(base)) {
    const numeric = Object.keys(base).filter((key) => /^\d+$/.test(key)).sort((a, b) => Number(a) - Number(b));
    if (numeric.length > 0) base = numeric.map((key) => (base as Record<string, unknown>)[key]);
  }
  const list = Array.isArray(base) ? base : base === null || base === undefined ? [] : [base];
  return list.map((entry, index) => {
    const item: DisplayItem = isObject(entry) ? { ...entry, _url: url } : { value: entry, _url: url };
    return { ...item, _key: itemKey(item, index) };
  });
};

/** Text for a scalar, or "" for nothing worth showing (objects included). */
const textOf = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString("fr-FR") : "";
  if (typeof value === "boolean") return value ? "oui" : "non";
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(", ");
  return "";
};

/** Fills "{{path}}" placeholders; empty when none of them has a value. */
const fillTemplate = (template: string, item: DisplayItem): string => {
  let filled = false;
  const text = template.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, path: string) => {
    const value = textOf(valueAt(item, path));
    if (value) filled = true;
    return value;
  });
  return filled ? text.replace(/\s+/g, " ").trim() : "";
};

/** A block's text: its template, or its field. */
export const blockText = (block: DisplayBlock, item: DisplayItem): string =>
  block.template ? fillTemplate(block.template, item) : block.field ? textOf(valueAt(item, block.field)) : "";

/** An absolute http(s) URL (relative ones resolved against the scraped page), or null. */
export const safeUrl = (value: unknown, base: string, allowDataImage = false): string | null => {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  if (allowDataImage && /^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(raw)) return raw;
  try {
    const url = new URL(raw, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

/** First image URL of a value: a string, a list of them, or an object with src/url. */
export const imageUrl = (value: unknown, base: string): string | null => {
  if (Array.isArray(value)) return value.length ? imageUrl(value[0], base) : null;
  if (isObject(value)) return imageUrl(value.src ?? value.url ?? value.href, base);
  // srcset-like strings: keep the first candidate.
  return typeof value === "string" ? safeUrl(value.trim().split(/\s+/)[0], base, true) : null;
};

/** A number read from scraped text ("1 299,90 €", "12.5", "3,2k" → 3.2), or NaN. */
export const toNumber = (value: unknown): number => {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return NaN;
  const match = value.replace(/[\s\u00a0\u202f]/g, "").match(/-?\d[\d.,]*/);
  if (!match) return NaN;
  let digits = match[0];
  const comma = digits.lastIndexOf(",");
  const dot = digits.lastIndexOf(".");
  if (comma > -1 && dot > -1) digits = comma > dot ? digits.replace(/\./g, "").replace(",", ".") : digits.replace(/,/g, "");
  else if (comma > -1) digits = /,\d{3}$/.test(digits) && digits.indexOf(",") !== comma ? digits.replace(/,/g, "") : digits.replace(",", ".");
  return Number(digits);
};

/** A price: numbers (or plain numeric strings) formatted in `currency`, other text kept as is. */
export const formatPrice = (value: unknown, currency?: string): string => {
  const plain = typeof value === "number" || (typeof value === "string" && /^\s*-?\d+(?:[.,]\d+)?\s*$/.test(value));
  if (!plain) return textOf(value);
  const amount = toNumber(value);
  if (!Number.isFinite(amount)) return textOf(value);
  try {
    return currency ? amount.toLocaleString("fr-FR", { style: "currency", currency }) : amount.toLocaleString("fr-FR");
  } catch {
    return amount.toLocaleString("fr-FR");
  }
};

/** A date in French, or the original text when it is not a date. */
export const formatDate = (value: unknown): string => {
  const text = textOf(value);
  if (!text) return "";
  const date = new Date(typeof value === "number" ? value : text);
  return Number.isNaN(date.getTime()) ? text : date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
};

/** Tags: a list of values, or a comma-separated string. */
export const tagsOf = (value: unknown): string[] => {
  const list = Array.isArray(value) ? value.map(textOf) : typeof value === "string" ? value.split(",").map((tag) => tag.trim()) : [textOf(value)];
  return list.filter(Boolean).slice(0, 12);
};

const compareValues = (a: unknown, b: unknown): number => {
  const [left, right] = [textOf(a), textOf(b)];
  if (!left || !right) return left ? -1 : right ? 1 : 0;
  const [x, y] = [toNumber(a), toNumber(b)];
  if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return x - y;
  return left.localeCompare(right, "fr", { numeric: true, sensitivity: "base" });
};

/** Items grouped per URL (or in one group), sorted and limited as the display says. */
export const groupItems = (sources: SchedulerSource[], display: SchedulerDisplay): DisplayGroup[] => {
  const groups = sources
    .filter((source) => source.result !== null && source.result !== undefined)
    .map((source) => ({ url: source.url, items: itemsOf(source.result, source.url, display.items) }));
  const merged = display.group_by_url ? groups : [{ url: "", items: groups.flatMap((group) => group.items) }];
  const sort = display.sort;
  return merged.map((group) => ({
    ...group,
    items: sort ? [...group.items].sort((a, b) => {
      // Missing values stay last in both orders.
      const [x, y] = [valueAt(a, sort.field), valueAt(b, sort.field)];
      if (!textOf(x) || !textOf(y)) return compareValues(x, y);
      return sort.order === "desc" ? compareValues(y, x) : compareValues(x, y);
    }) : group.items,
  }));
};

/** The scraper's former display template, read as a display. */
export const displayFromTemplate = (template: TemplateBlock[] | null | undefined): SchedulerDisplay | null => {
  if (!Array.isArray(template) || template.length === 0) return null;
  return { layout: "cards", blocks: template.map(({ type, field, label }) => ({ type, field, ...(label && { label }) })) };
};

const KEY_HINTS: [DisplayBlock["type"], RegExp][] = [
  ["image", /^(image|img|photo|picture|thumbnail|thumb|cover|visuel|vignette)s?$/i],
  ["title", /^(title|titre|name|nom|label|libelle|heading)$/i],
  ["price", /^(price|prix|amount|montant|tarif)$/i],
  ["text", /^(description|desc|summary|resume|excerpt|subtitle|text|texte)$/i],
  ["date", /^(date|published|published_at|created_at|updated_at)$/i],
  ["link", /^(link|href|lien|permalink)$/i],
];

/** Without any configuration: cards when the items look like products / articles, else a table. */
export const guessDisplay = (items: DisplayItem[]): SchedulerDisplay => {
  const keys = [...new Set(items.slice(0, 20).flatMap((item) => Object.keys(item)))].filter((key) => key !== "_url" && key !== "_key");
  const pick = (type: DisplayBlock["type"]) => keys.find((key) => KEY_HINTS.some(([hint, pattern]) => hint === type && pattern.test(key)));
  const [image, title, price, text, date, link] = (["image", "title", "price", "text", "date", "link"] as const).map(pick);
  const url = link ?? keys.find((key) => /^url$/i.test(key));
  if (title && (image || price || text)) {
    const blocks: DisplayBlock[] = [];
    if (image) blocks.push({ type: "image", field: image, ...(url && { link: url }) });
    blocks.push({ type: "title", field: title, ...(url && { link: url }) });
    if (text) blocks.push({ type: "text", field: text, lines: 3 });
    if (price) blocks.push({ type: "price", field: price });
    if (date) blocks.push({ type: "date", field: date });
    return { layout: "cards", blocks };
  }
  const scalar = keys.filter((key) => items.some((item) => textOf(item[key]) !== "" && !isObject(item[key]))).slice(0, 8);
  return { layout: "table", blocks: (scalar.length ? scalar : ["value"]).map((key) => ({ type: /^(url|link|href)$/i.test(key) ? "link" : "text", field: key, label: key })) };
};

/** Same key as the API (api/src/utils/scrapeItems.ts): an item's identity across runs. */
export const itemKey = (item: DisplayItem, index: number) =>
  `${item._url}#${textOf(item.url ?? item.href ?? item.link ?? item.lien) || textOf(item.title ?? item.name ?? item.titre ?? item.nom) || index}`;

export interface Series {
  key: string;
  label: string;
  points: { t: number; v: number }[];
}

/** One series per item over the runs of every URL, for `field` (items without numbers dropped). */
export const seriesOf = (sources: SchedulerSource[], field: string): Series[] => {
  const byKey = new Map<string, Series>();
  for (const source of sources) {
    for (const point of source.history ?? []) {
      const t = new Date(point.at).getTime();
      for (const item of point.items) {
        const v = item.values[field];
        if (v === null || v === undefined || !Number.isFinite(v)) continue;
        let series = byKey.get(item.key);
        if (!series) byKey.set(item.key, (series = { key: item.key, label: item.label, points: [] }));
        series.label = item.label;
        series.points.push({ t, v });
      }
    }
  }
  return [...byKey.values()].filter((series) => series.points.length > 0).map((series) => ({ ...series, points: series.points.sort((a, b) => a.t - b.t) }));
};

/** A number in French (2 decimals at most). */
export const formatNumber = (value: number) => value.toLocaleString("fr-FR", { maximumFractionDigits: 2 });

/** Change between the first and last points, in percent (null without two points or from 0). */
export const changePercent = (points: { v: number }[]) => {
  if (points.length < 2 || points[0].v === 0) return null;
  return ((points[points.length - 1].v - points[0].v) / Math.abs(points[0].v)) * 100;
};
