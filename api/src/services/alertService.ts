import { prisma } from "../config/prismaClient";
import type { AlertOperator, Prisma } from "../generated/prisma/client";
import { httpError } from "../utils/httpError";
import { itemKey, itemLabel, itemsOf, textOf, toNumber, valueAt, type ScrapedItem } from "../utils/scrapeItems";
import { notify } from "./notificationService";
import { schedulerPreview } from "./schedulerService";

// Scraping alerts: "tell me when the price goes below 50 €". Evaluated after each run of the
// scheduler; an alert fires when an item starts meeting its condition (or its value changes),
// not at every run while it stays true.

export const ALERT_OPERATORS = ["BELOW", "ABOVE", "CHANGES", "CONTAINS"] as const;

const OPERATOR_TEXT: Record<AlertOperator, string> = {
  BELOW: "passe sous",
  ABOVE: "passe au-dessus de",
  CHANGES: "change",
  CONTAINS: "contient",
};

export interface AlertInput {
  field: unknown;
  operator: unknown;
  value?: unknown;
  email?: unknown;
  active?: unknown;
}

/** Validated alert settings (field path, operator, value). */
export const parseAlert = (input: AlertInput, partial = false) => {
  const data: { field?: string; operator?: AlertOperator; value?: string | null; email?: boolean; active?: boolean } = {};
  if (!partial || input.field !== undefined) {
    if (typeof input.field !== "string" || !input.field.trim() || input.field.length > 100 || /[{}]/.test(input.field)) throw httpError("Champ surveillé invalide (ex. \"price\").");
    data.field = input.field.trim();
  }
  if (!partial || input.operator !== undefined) {
    if (!ALERT_OPERATORS.includes(input.operator as AlertOperator)) throw httpError(`Condition invalide (${ALERT_OPERATORS.join(", ")}).`);
    data.operator = input.operator as AlertOperator;
  }
  if (!partial || input.value !== undefined) {
    const value = input.value === null || input.value === undefined ? "" : String(input.value).trim();
    data.value = value || null;
  }
  const operator = data.operator;
  if (operator && operator !== "CHANGES") {
    if (!data.value) throw httpError("Une valeur est nécessaire pour cette condition.");
    if ((operator === "BELOW" || operator === "ABOVE") && !Number.isFinite(toNumber(data.value))) throw httpError("Le seuil doit être un nombre.");
  }
  if (input.email !== undefined) data.email = Boolean(input.email);
  if (input.active !== undefined) data.active = Boolean(input.active);
  return data;
};

/** "price passe sous 50" */
export const describeAlert = (alert: { field: string; operator: AlertOperator; value: string | null }) =>
  `${alert.field} ${OPERATOR_TEXT[alert.operator]}${alert.operator === "CHANGES" ? "" : ` ${alert.value}`}`;

type State = Record<string, string | boolean>;

/**
 * Items for which the alert fires, given what it saw at the previous run (`previous`), and the
 * state to keep for the next run.
 */
export const checkAlert = (
  alert: { field: string; operator: AlertOperator; value: string | null },
  items: ScrapedItem[],
  previous: State,
): { hits: { item: ScrapedItem; value: string; before?: string }[]; state: State } => {
  const state: State = {};
  const hits: { item: ScrapedItem; value: string; before?: string }[] = [];
  const threshold = toNumber(alert.value);
  const needle = (alert.value ?? "").toLowerCase();
  items.forEach((item, index) => {
    const key = itemKey(item, index);
    const raw = valueAt(item, alert.field);
    const text = textOf(raw);
    if (alert.operator === "CHANGES") {
      if (!text) return;
      state[key] = text;
      const before = previous[key];
      if (typeof before === "string" && before !== text) hits.push({ item, value: text, before });
      return;
    }
    let met: boolean;
    if (alert.operator === "CONTAINS") met = Boolean(text) && text.toLowerCase().includes(needle);
    else {
      const number = toNumber(raw);
      met = Number.isFinite(number) && Number.isFinite(threshold) && (alert.operator === "BELOW" ? number < threshold : number > threshold);
    }
    state[key] = met;
    if (met && previous[key] !== true) hits.push({ item, value: text });
  });
  return { hits, state };
};

/** Evaluates the active alerts of a scheduler on its latest results and notifies their owners. */
export const evaluateAlerts = async (schedulerId: number) => {
  const alerts = await prisma.schedulerAlert.findMany({ where: { schedulerId, active: true } });
  if (!alerts.length) return 0;
  const preview = await schedulerPreview(schedulerId);
  const itemsPath = (preview.display as { items?: string } | null)?.items;
  const items = preview.sources.flatMap((source) => (source.result === null ? [] : itemsOf(source.result, source.url, itemsPath)));
  let fired = 0;
  for (const alert of alerts) {
    const { hits, state } = checkAlert(alert, items, (alert.last_state as State | null) ?? {});
    await prisma.schedulerAlert.update({
      where: { id: alert.id },
      data: { last_state: state as Prisma.InputJsonObject, ...(hits.length && { last_triggered_at: new Date() }) },
    });
    if (!hits.length) continue;
    fired += 1;
    const lines = hits.slice(0, 8).map(({ item, value, before }) => `${itemLabel(item)} : ${before ? `${before} → ` : ""}${value}`);
    if (hits.length > 8) lines.push(`… et ${hits.length - 8} autre${hits.length - 8 > 1 ? "s" : ""}`);
    await notify(alert.userId, {
      title: `${preview.title} : ${describeAlert(alert)}`,
      body: lines.join("\n"),
      link: `/scraping-scheduler/${schedulerId}`,
      email: alert.email,
      kind: "alert",
    });
  }
  return fired;
};
