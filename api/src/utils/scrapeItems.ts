// Scraped results read as lists of items, like the scheduler blocks do in the app
// (app/src/utils/schedulerDisplay.ts): shared by alerts and reports.

export type ScrapedItem = Record<string, unknown> & { _url: string };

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

/** The items of one result (the worker stores `{ url, ...result }`, arrays as numeric keys). */
export const itemsOf = (result: unknown, url: string, itemsPath?: string): ScrapedItem[] => {
  let base = itemsPath ? valueAt(result, itemsPath) : result;
  if (!itemsPath && isObject(base)) {
    const numeric = Object.keys(base).filter((key) => /^\d+$/.test(key)).sort((a, b) => Number(a) - Number(b));
    if (numeric.length > 0) base = numeric.map((key) => (base as Record<string, unknown>)[key]);
  }
  const list = Array.isArray(base) ? base : base === null || base === undefined ? [] : [base];
  return list.map((entry) => (isObject(entry) ? { ...entry, _url: url } : { value: entry, _url: url }));
};

/** Text for a scalar ("" for nothing). */
export const textOf = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "oui" : "non";
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join(", ");
  return "";
};

/** A number read from scraped text ("1 299,90 €", "$1,299.90"), or NaN. */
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

/** A readable name for an item (its title, name… or the scraped URL). */
const LABEL_KEYS = ["title", "name", "titre", "nom", "label", "product", "produit", "ville", "city", "lieu", "location", "symbol", "ticker"];

export const itemLabel = (item: ScrapedItem) =>
  LABEL_KEYS.map((key) => textOf(item[key])).find(Boolean) ||
  // Else the first short text of the item that is not a link ("Lyon" for { ville, temperature }).
  Object.entries(item).map(([key, value]) => (key.startsWith("_") || typeof value !== "string" ? "" : textOf(value))).find((text) => text && text.length <= 60 && !/^(https?:)?\/\//.test(text) && !Number.isFinite(toNumber(text))) ||
  item._url;

/** A stable key for an item across runs: its own link or title, else its position on its page. */
export const itemKey = (item: ScrapedItem, index: number) =>
  `${item._url}#${textOf(item.url ?? item.href ?? item.link ?? item.lien) || textOf(item.title ?? item.name ?? item.titre ?? item.nom) || index}`;
