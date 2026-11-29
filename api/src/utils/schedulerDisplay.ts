import { httpError } from "./httpError";

// How a scheduler's results are shown in pages (::scheduler[id]::). A declarative layout, never
// HTML or code: the app renders it with its own components. Each block reads one value of a
// scraped item (`field`, a dotted path) or composes several (`template`, "{{path}}" placeholders).
// The validated copy is rebuilt key by key, so unknown keys are dropped.

const DISPLAY_LAYOUTS = ["cards", "gallery", "list", "table", "chart"] as const;
const DISPLAY_BLOCK_TYPES = ["image", "title", "text", "link", "badge", "price", "date", "tags", "trend"] as const;
const DISPLAY_TONES = ["neutral", "indigo", "neon", "coral", "danger"] as const;
const DISPLAY_ASPECTS = ["square", "landscape", "portrait"] as const;

const MAX_BLOCKS = 20;
const MAX_LIMIT = 200;
const MAX_TEXT = 300;
const MAX_TEMPLATE = 500;

type Layout = (typeof DISPLAY_LAYOUTS)[number];
type BlockType = (typeof DISPLAY_BLOCK_TYPES)[number];
type Tone = (typeof DISPLAY_TONES)[number];
type Aspect = (typeof DISPLAY_ASPECTS)[number];

interface DisplayBlock {
  type: BlockType;
  field?: string;
  template?: string;
  label?: string;
  link?: string;
  tone?: Tone;
  currency?: string;
  lines?: number;
  aspect?: Aspect;
}

interface SchedulerDisplay {
  layout: Layout;
  /** Layout "chart": the numeric field plotted over time, one line per item. */
  chart?: { field: string; label?: string; series?: string };
  columns?: number;
  items?: string;
  group_by_url?: boolean;
  sort?: { field: string; order: "asc" | "desc" };
  limit?: number;
  blocks: DisplayBlock[];
}

/** For the assistant (tool descriptions): the whole format, with an example. */
export const DISPLAY_GUIDE =
  "`display` règle l’affichage des résultats dans les pages (::scheduler[id]::), toutes URL confondues : " +
  "{ layout: cards (cartes) | gallery (images en mosaïque, texte sur l’image) | list (lignes avec vignette) | table | chart (courbe de l’historique : chart: { field: chemin d’une valeur numérique, ex. \"price\", label?, series?: chemin du nom de chaque courbe, ex. \"title\" }, une ligne par élément, 8 max ; blocks facultatif), " +
  "columns?: 1-4 (cards/gallery), items?: chemin du tableau d’éléments dans chaque résultat (ex. \"products\" ; par défaut le résultat lui-même, ou ses éléments si c’est un tableau), " +
  "group_by_url?: une section par URL, sort?: { field, order: asc|desc }, limit?: 1-200, " +
  "blocks: [{ type: image|title|text|link|badge|price|date|tags|trend (mini-courbe de l’historique de field et variation en %), field?: chemin pointé de la valeur (ex. \"seller.name\", \"_url\" = URL scrapée), " +
  "template?: texte avec {{chemin}} à la place de field (ex. \"{{city}} · {{surface}} m²\"), label?: légende (texte du lien pour link, en-tête de colonne pour table), " +
  "link?: chemin d’une URL qui rend le titre ou l’image cliquable, tone?: neutral|indigo|neon|coral|danger (badge, price), currency?: code ISO (price, ex. EUR), " +
  "lines?: 1-6 (lignes max d’un text), aspect?: square|landscape|portrait (image) }] }. " +
  "Les URL relatives sont résolues depuis la page scrapée. Lis d’abord un résultat (read_scheduler) pour connaître les champs. " +
  "Ex. { layout: \"cards\", columns: 3, blocks: [{ type: \"image\", field: \"image\", link: \"url\" }, { type: \"title\", field: \"title\", link: \"url\" }, { type: \"price\", field: \"price\", currency: \"EUR\" }, { type: \"badge\", field: \"stock\", tone: \"neon\" }] }.";

const fail = (message: string): never => {
  throw httpError(`Affichage invalide : ${message}`);
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], name: string): T => {
  if (typeof value !== "string" || !allowed.includes(value as T)) fail(`« ${name} » doit valoir ${allowed.join(", ")}.`);
  return value as T;
};

const text = (value: unknown, name: string, max = MAX_TEXT) => {
  if (typeof value !== "string" || !value.trim()) fail(`« ${name} » doit être un texte non vide.`);
  const trimmed = (value as string).trim();
  if (trimmed.length > max) fail(`« ${name} » dépasse ${max} caractères.`);
  return trimmed;
};

/** A dotted path into an item: segments are keys of the scraped objects (array indexes included). */
const path = (value: unknown, name: string) => {
  const result = text(value, name, 100);
  if (/[{}]/.test(result) || result.split(".").some((segment) => !segment.trim())) fail(`« ${name} » doit être un chemin comme "price" ou "seller.name".`);
  return result;
};

const integer = (value: unknown, name: string, min: number, max: number) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) fail(`« ${name} » doit être un entier de ${min} à ${max}.`);
  return value as number;
};

const block = (value: unknown, index: number): DisplayBlock => {
  const where = `blocks[${index}]`;
  if (!isObject(value)) return fail(`${where} doit être un objet.`);
  const type = oneOf(value.type, DISPLAY_BLOCK_TYPES, `${where}.type`);
  const result: DisplayBlock = { type };
  if (value.field !== undefined) result.field = path(value.field, `${where}.field`);
  if (value.template !== undefined) {
    if (type === "image" || type === "tags" || type === "trend") fail(`${where} : template ne s’applique pas aux blocs ${type}, utilise field.`);
    result.template = text(value.template, `${where}.template`, MAX_TEMPLATE);
    if (!/\{\{[^{}]+\}\}/.test(result.template)) fail(`${where}.template doit contenir au moins un {{chemin}}.`);
  }
  if (!result.field === !result.template) fail(`${where} doit avoir soit field, soit template.`);
  if (value.label !== undefined) result.label = text(value.label, `${where}.label`, 100);
  if (value.link !== undefined) result.link = path(value.link, `${where}.link`);
  if (value.tone !== undefined) result.tone = oneOf(value.tone, DISPLAY_TONES, `${where}.tone`);
  if (value.currency !== undefined) {
    if (typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency)) fail(`${where}.currency doit être un code ISO comme EUR.`);
    result.currency = value.currency as string;
  }
  if (value.lines !== undefined) result.lines = integer(value.lines, `${where}.lines`, 1, 6);
  if (value.aspect !== undefined) result.aspect = oneOf(value.aspect, DISPLAY_ASPECTS, `${where}.aspect`);
  return result;
};

/** Validates a display configuration; `null` clears it (the scraper's template is used again). */
export const parseSchedulerDisplay = (value: unknown): SchedulerDisplay | null => {
  if (value === null) return null;
  if (!isObject(value)) return fail("un objet { layout, blocks } est attendu.");
  const display: SchedulerDisplay = { layout: oneOf(value.layout ?? "cards", DISPLAY_LAYOUTS, "layout"), blocks: [] };
  if (value.columns !== undefined) display.columns = integer(value.columns, "columns", 1, 4);
  if (value.items !== undefined) display.items = path(value.items, "items");
  if (value.group_by_url !== undefined) {
    if (typeof value.group_by_url !== "boolean") fail("« group_by_url » doit être un booléen.");
    display.group_by_url = value.group_by_url as boolean;
  }
  if (value.sort !== undefined) {
    if (!isObject(value.sort)) fail("« sort » doit être { field, order }.");
    const sort = value.sort as Record<string, unknown>;
    display.sort = { field: path(sort.field, "sort.field"), order: sort.order === undefined ? "asc" : oneOf(sort.order, ["asc", "desc"] as const, "sort.order") };
  }
  if (value.limit !== undefined) display.limit = integer(value.limit, "limit", 1, MAX_LIMIT);
  if (display.layout === "chart") {
    if (!isObject(value.chart)) fail("« chart » doit être { field, label? } pour la mise en page chart.");
    const chart = value.chart as Record<string, unknown>;
    display.chart = {
      field: path(chart.field, "chart.field"),
      ...(chart.label !== undefined && { label: text(chart.label, "chart.label", 60) }),
      ...(chart.series !== undefined && { series: path(chart.series, "chart.series") }),
    };
    // Blocks are optional for a chart (they only name the lines).
    if (value.blocks === undefined) return display;
  }
  if (!Array.isArray(value.blocks) || value.blocks.length === 0) fail("« blocks » doit être une liste d’au moins un bloc.");
  const blocks = value.blocks as unknown[];
  if (blocks.length > MAX_BLOCKS) fail(`${MAX_BLOCKS} blocs au maximum.`);
  display.blocks = blocks.map(block);
  return display;
};
