import { SCHEDULER_TIMEZONE } from "./cronSchedule";

// Built-in page templates (Markdown of text pages, or the JSON of a to-do list), used by the
// "Partir d'un modèle" picker, create_page and the page of the day.

export interface PageTemplate {
  id: string;
  label: string;
  description: string;
  icon: string;
  type: "TEXT" | "TODO";
  /** Content, given today's long date ("lundi 30 novembre 2026"). */
  content: (today: string) => string;
}

const todo = (title: string) => ({ id: Math.random().toString(36).slice(2, 9), title, description: "", completed: false, createdAt: new Date().toISOString() });

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: "meeting",
    label: "Compte-rendu de réunion",
    description: "Participants, ordre du jour, décisions et actions",
    icon: "🗓️",
    type: "TEXT",
    content: (today) =>
      [
        `**Date :** ${today}`,
        "**Participants :** ",
        "",
        "## Ordre du jour",
        "",
        "1. ",
        "",
        "## Notes",
        "",
        "",
        "## Décisions",
        "",
        "- ",
        "",
        "## Actions",
        "",
        "- [ ] ",
      ].join("\n"),
  },
  {
    id: "journal",
    label: "Journal",
    description: "Objectifs du jour, notes et bilan",
    icon: "📓",
    type: "TEXT",
    content: (today) =>
      [
        `> [!NOTE]`,
        `> ${today.charAt(0).toUpperCase()}${today.slice(1)}`,
        "",
        "## Objectifs du jour",
        "",
        "- [ ] ",
        "",
        "## Notes",
        "",
        "",
        "## Bilan",
        "",
        "Ce qui s’est bien passé : ",
        "",
        "À améliorer demain : ",
      ].join("\n"),
  },
  {
    id: "project",
    label: "Projet",
    description: "Objectif, jalons, tâches et ressources",
    icon: "🚀",
    type: "TEXT",
    content: () =>
      [
        "> [!TIP]",
        "> En une phrase : ce que ce projet doit accomplir.",
        "",
        "## Objectifs",
        "",
        "- ",
        "",
        "## Jalons",
        "",
        "| Jalon | Échéance | Statut |",
        "| --- | --- | --- |",
        "| Lancement |  | À faire |",
        "| Livraison |  | À faire |",
        "",
        "## Tâches",
        "",
        "- [ ] ",
        "",
        "## Ressources",
        "",
        "- ",
        "",
        "<details>",
        "<summary>Notes et idées</summary>",
        "",
        "…",
        "",
        "</details>",
      ].join("\n"),
  },
  {
    id: "week",
    label: "Plan de la semaine",
    description: "Priorités et une section par jour",
    icon: "🗂️",
    type: "TEXT",
    content: () =>
      ["## Priorités de la semaine", "", "1. ", "", ...["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi"].flatMap((day) => [`## ${day}`, "", "- [ ] ", ""]), "## Week-end", "", "- "].join("\n"),
  },
  {
    id: "checklist",
    label: "Liste de départ",
    description: "Une liste de tâches à cocher (to-do)",
    icon: "✅",
    type: "TODO",
    content: () => JSON.stringify({ todos: [todo("Première tâche"), todo("Deuxième tâche")] }),
  },
];

export const findTemplate = (id: unknown) => (typeof id === "string" ? PAGE_TEMPLATES.find((template) => template.id === id) : undefined);

/** "lundi 30 novembre 2026" in the workspace time zone. */
export const longDate = (now = new Date(), timeZone = SCHEDULER_TIMEZONE) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(now);

/** Title of the page of the day: "30 novembre 2026". */
export const dailyTitle = (now = new Date(), timeZone = SCHEDULER_TIMEZONE) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone, day: "numeric", month: "long", year: "numeric" }).format(now);

/** Templates as listed to clients (without the content function). */
export const templateList = () => PAGE_TEMPLATES.map(({ id, label, description, icon, type }) => ({ id, label, description, icon, type }));
