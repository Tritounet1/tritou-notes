import type { Editor, Range } from "@tiptap/core";

// The "/" menu of text pages: block types (Notion-like) and the app's own blocks.

export type SlashAction = "page" | "image" | "file" | "image-ia" | "planificateur" | "scrape";

export interface SlashCommand {
  id: string;
  label: string;
  description: string;
  /** Short glyph shown in the menu tile. */
  glyph: string;
  group: "Blocs" | "Insérer" | "Pages";
  /** Also matched when filtering (the former /names included). */
  keywords: string[];
  /** Commands that need a permission the user may not have. */
  permission?: "useAiChatBot";
  run: (editor: Editor, range: Range, actions: SlashActions) => void;
}

export interface SlashActions {
  /** Opens the flow of an app block, which then inserts it at `position`. */
  open: (action: SlashAction, position: number) => void;
}

const block = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range);

const today = () => new Date().toLocaleDateString("fr-FR", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
const now = () => new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

/** Starts an app block flow at the position of the deleted "/query". */
const openAction = (action: SlashAction) => (editor: Editor, range: Range, actions: SlashActions) => {
  editor.chain().focus().deleteRange(range).run();
  actions.open(action, editor.state.selection.from);
};

const SLASH_COMMANDS: SlashCommand[] = [
  { id: "text", label: "Texte", description: "Paragraphe simple", glyph: "T", group: "Blocs", keywords: ["paragraphe", "texte"], run: (e, r) => block(e, r).setParagraph().run() },
  { id: "h1", label: "Titre 1", description: "Grand titre de section", glyph: "H1", group: "Blocs", keywords: ["titre", "heading", "h1"], run: (e, r) => block(e, r).setHeading({ level: 1 }).run() },
  { id: "h2", label: "Titre 2", description: "Titre moyen", glyph: "H2", group: "Blocs", keywords: ["titre", "heading", "h2"], run: (e, r) => block(e, r).setHeading({ level: 2 }).run() },
  { id: "h3", label: "Titre 3", description: "Petit titre", glyph: "H3", group: "Blocs", keywords: ["titre", "heading", "h3"], run: (e, r) => block(e, r).setHeading({ level: 3 }).run() },
  { id: "todo", label: "Liste de tâches", description: "Cases à cocher", glyph: "☐", group: "Blocs", keywords: ["checkbox", "tache", "todo", "case"], run: (e, r) => block(e, r).toggleTaskList().run() },
  { id: "bullets", label: "Liste à puces", description: "Liste simple", glyph: "•", group: "Blocs", keywords: ["list", "liste", "puces"], run: (e, r) => block(e, r).toggleBulletList().run() },
  { id: "numbers", label: "Liste numérotée", description: "Liste ordonnée", glyph: "1.", group: "Blocs", keywords: ["liste", "numero", "ordonnee"], run: (e, r) => block(e, r).toggleOrderedList().run() },
  { id: "quote", label: "Citation", description: "Mettre un passage en avant", glyph: "“", group: "Blocs", keywords: ["quote", "citation"], run: (e, r) => block(e, r).setBlockquote().run() },
  {
    id: "callout", label: "Encadré", description: "Note, astuce ou avertissement mis en avant", glyph: "💡", group: "Blocs", keywords: ["callout", "encadre", "note", "astuce", "attention"],
    run: (e, r) => block(e, r).insertContent({ type: "callout", attrs: { kind: "TIP" }, content: [{ type: "paragraph" }] }).run(),
  },
  {
    id: "toggle", label: "Section repliable", description: "Un titre qui déplie son contenu", glyph: "▸", group: "Blocs", keywords: ["toggle", "repliable", "details", "accordeon"],
    run: (e, r) => block(e, r).insertContent({ type: "toggle", attrs: { summary: "", open: true }, content: [{ type: "paragraph" }] }).run(),
  },
  {
    id: "toc", label: "Sommaire", description: "Table des matières des titres de la page", glyph: "☰", group: "Blocs", keywords: ["sommaire", "table", "matieres", "toc", "plan"],
    run: (e, r) => block(e, r).insertContent({ type: "embedBlock", attrs: { source: "::toc[]::" } }).run(),
  },
  { id: "divider", label: "Séparateur", description: "Ligne horizontale", glyph: "—", group: "Blocs", keywords: ["divider", "separateur", "ligne", "hr"], run: (e, r) => block(e, r).setHorizontalRule().run() },
  {
    id: "code", label: "Code", description: "Bloc de code avec coloration", glyph: "{}", group: "Blocs", keywords: ["code"],
    run: (e, r) => block(e, r).insertContent({ type: "codeFence", attrs: { language: "", code: "", focus: true } }).run(),
  },
  {
    id: "table", label: "Tableau", description: "Tableau de 3 × 3", glyph: "▦", group: "Blocs", keywords: ["table", "tableau"],
    run: (e, r) => block(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  { id: "page", label: "Sous-page", description: "Crée une sous-page et l’ouvre", glyph: "¶", group: "Insérer", keywords: ["page", "sous-page"], run: openAction("page") },
  { id: "image", label: "Image", description: "Depuis votre appareil", glyph: "▣", group: "Insérer", keywords: ["image", "photo"], run: openAction("image") },
  { id: "file", label: "Fichier", description: "PDF, document… joint à la page", glyph: "📎", group: "Insérer", keywords: ["fichier", "pdf", "piece", "jointe", "document"], run: openAction("file") },
  { id: "image-ia", label: "Image IA", description: "Générer une image avec l’IA", glyph: "✦", group: "Insérer", keywords: ["image-ia", "ia", "generer"], permission: "useAiChatBot", run: openAction("image-ia") },
  { id: "scheduler", label: "Planificateur", description: "Données live d’un planificateur", glyph: "↻", group: "Insérer", keywords: ["planificateur", "scheduler", "scraping"], run: openAction("planificateur") },
  { id: "scrape", label: "Scraper une URL", description: "Insère le résultat d’un scrape", glyph: "↯", group: "Insérer", keywords: ["scrape", "url"], run: openAction("scrape") },
  { id: "date", label: "Date du jour", description: "Insère la date", glyph: "31", group: "Insérer", keywords: ["date", "jour", "aujourdhui"], run: (e, r) => block(e, r).insertContent(today()).run() },
  { id: "time", label: "Heure", description: "Insère l’heure actuelle", glyph: "◷", group: "Insérer", keywords: ["time", "heure"], run: (e, r) => block(e, r).insertContent(now()).run() },
];

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Commands matching what was typed after "/" (label or keyword, accents ignored). */
export const filterSlashCommands = (query: string, can: (permission: "useAiChatBot") => boolean): SlashCommand[] => {
  const q = fold(query.trim());
  return SLASH_COMMANDS.filter((command) => (!command.permission || can(command.permission)) &&
    (!q || [command.label, ...command.keywords].some((word) => fold(word).split(/[\s-]+/).some((part) => part.startsWith(q)) || fold(word).startsWith(q))));
};
