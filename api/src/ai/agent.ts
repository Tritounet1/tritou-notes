import { prisma } from "../config/prismaClient";
import type { AiRole, Prisma } from "../generated/prisma/client";
import { chatCompletion, completeText, type AiConfig, type Usage, type ChatMessage, type ContentPart } from "./openrouter";
import { runTool, toolDefinitions, type ToolContext } from "./tools";

/** Model calls per user message; each call may run several tools. */
export const MAX_STEPS = 10;

/** How the workspace works and how to use the tools: shared by the assistant and the MCP server. */
export const WORKSPACE_GUIDE = [
  "Les outils couvrent toute l’app : pages, dossiers, scrapers, planificateurs, instances de scrape et, pour les administrateurs, permissions des utilisateurs. N’affirme jamais qu’une action est impossible sans avoir vérifié les outils.",
  "Ne modifie QUE ce qui est demandé : ne renomme rien, ne touche à aucun autre élément (scraper, planificateur, page) de ta propre initiative ; si un autre changement semble utile, propose-le sans le faire. Les modifications de pages restent annulables depuis leur historique ; une page supprimée (delete_page) va à la corbeille, restaurable 30 jours (list_trash, restore_page) ; les autres suppressions (delete_*) sont définitives. Ne supprime que sur demande explicite, en nommant ce qui sera supprimé.",
  "Pour une question sur le contenu de l’espace (ce qui a été écrit, décidé, noté sur un sujet), commence par semantic_search (recherche par le sens), puis lis les pages trouvées ; search_pages cherche les mots exacts.",
  "Scraping : un planificateur suit des URL (add_scheduler_url) et les scrape selon son cron (5 champs, ex. « 0 0 * * * » = tous les jours à minuit) une fois activé (status ACTIVATE). Chaque URL est traitée par le scraper ACTIVE dont base_url contient son origine : si aucun ne convient, signale-le et propose de créer ou d’activer le scraper, sans modifier un scraper existant sans accord. Pour tester une URL tout de suite : run_scrape puis wait_for_instance.",
  "Les pages racines peuvent être rangées dans des dossiers (list_folders) ; les sous-pages restent sous leur page parente.",
  "Lis toujours une page avant de la modifier. Pour une modification ponctuelle, utilise edit_page plutôt que de réécrire toute la page.",
  "Les pages texte sont en Markdown (GFM : titres, listes, cases - [ ], tableaux, blocs de code ; encadrés au format « > [!NOTE] » / TIP / IMPORTANT / WARNING / CAUTION ; sections repliables « <details><summary>Titre</summary> … </details> »). Elles contiennent aussi des blocs spéciaux, chacun sur sa propre ligne, à conserver tels quels sauf demande explicite :",
  "- ::page[id]:: lien vers une sous-page ; ::scheduler[id]:: données live d’un planificateur ; ::link[…]:: lien web riche (vidéo intégrée, carte d’aperçu : à créer avec add_link_block) ; ::image[…]:: image (à ajouter depuis une URL avec upload_image) ; ::file[…]:: fichier joint (PDF…) ; ::toc[]:: sommaire des titres de la page.",
  "Pour citer une autre page dans le texte d’une page, écris un lien Markdown vers elle : [Titre](/document/id) (affiché comme une mention, et la page citée la liste dans « Mentionnée dans »).",
  "Les listes de tâches (TODO) se modifient avec update_todos, les tableurs (EXCEL, grille A1 à Z50, formules SUM, AVERAGE, COUNT, COUNTA, MIN, MAX, IF, AND, OR, ROUND, ABS, CONCAT, comparaisons, & et arithmétique) avec set_cells, les bases de données (DATABASE : colonnes typées, lignes) avec update_database. read_page les donne déjà structurés : lis-les avant de les modifier.",
];

/**
 * In-app links (assistant only: the chat turns these relative links into navigation; MCP
 * clients run outside the app).
 */
export const APP_LINKS_GUIDE = [
  "Liens vers l’app : quand tu cites un élément ou un écran de l’app, écris un lien Markdown relatif sur son nom, par exemple [Suivi prix Apple Watch](/document/6). L’utilisateur clique dessus pour y aller ; tu peux donc toujours donner le lien d’une page.",
  "Chemins : /document/{id} (page), /scraping-scheduler/{id} (planificateur), /scraper/{id} (scraper), /user/{id} (utilisateur), /dashboard (accueil), /scraping-schedulers, /scrapers, /instances, /users, /assistant, /settings (onglets : /settings?tab=account, ai, mail ou mcp).",
  "N’invente jamais un id : utilise ceux renvoyés par les outils. Pas de domaine (pas d’http://localhost…), seulement le chemin.",
];

export const buildSystemPrompt = (page: { id: number; title: string; type: string } | null, now = new Date()) =>
  [
    "Tu es l’assistant de Tritou Notes, une app de notes (pages Markdown, tableurs, to-do) avec du scraping web planifié.",
    "Réponds en français, de façon concise, sauf si l’utilisateur demande autre chose.",
    `Date du jour : ${now.toLocaleDateString("fr-FR", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}.`,
    page
      ? `L’utilisateur travaille sur la page #${page.id} « ${page.title || "Sans titre"} » (type ${page.type}). « cette page », « ici » ou « le document » désignent cette page.`
      : "Aucune page n’est ouverte : utilise list_pages ou search_pages pour trouver celles dont on parle.",
    "Agis directement quand on te le demande, puis résume ce que tu as changé.",
    ...WORKSPACE_GUIDE,
    ...APP_LINKS_GUIDE,
  ].join("\n");

type AiMessageRow = { id: number; role: string; data: Prisma.JsonValue; summary: string | null; created_at: Date };

export interface DisplayMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** User attachments, or actions taken by the assistant's tools. */
  attachments: string[];
  actions: { summary: string; ok: boolean }[];
  created_at: Date;
}

const textOf = (content: string | ContentPart[] | null) =>
  typeof content === "string"
    ? content
    : (content ?? [])
        .filter((part): part is Extract<ContentPart, { type: "text" }> => part.type === "text" && !part.text.startsWith("<fichier ") && !part.text.startsWith("<page ") && !part.text.startsWith(ATTACHMENT_NOTE))
        .map((part) => part.text)
        .join("\n");

/**
 * Folds stored chat-completions messages into chat bubbles: consecutive assistant
 * steps and their tool results become one assistant bubble with a list of actions.
 */
export const toDisplayMessages = (rows: AiMessageRow[]): DisplayMessage[] => {
  const out: DisplayMessage[] = [];
  for (const row of rows) {
    const message = row.data as unknown as ChatMessage;
    const last = out[out.length - 1];
    if (message.role === "user") {
      out.push({
        id: row.id,
        role: "user",
        text: textOf(message.content),
        attachments: row.summary ? row.summary.split("\n") : [],
        actions: [],
        created_at: row.created_at,
      });
    } else if (message.role === "assistant" || message.role === "tool") {
      const bubble =
        last?.role === "assistant"
          ? last
          : (out[out.push({ id: row.id, role: "assistant", text: "", attachments: [], actions: [], created_at: row.created_at }) - 1]);
      if (message.role === "assistant" && message.content) bubble.text = bubble.text ? `${bubble.text}\n\n${message.content}` : message.content;
      if (message.role === "tool" && row.summary) {
        bubble.actions.push({ summary: row.summary, ok: !/^Échec /.test(row.summary) });
      }
    }
  }
  return out;
};

/** Progress sent to the browser while a turn runs (server-sent events). */
export type TurnEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string }
  | { type: "action"; summary: string; ok: boolean };

/**
 * Makes a stored history acceptable to the provider: every tool call gets a result right
 * after its assistant message, and stray tool results are dropped. A turn interrupted
 * between the model call and its tool results (crash, redeploy) would otherwise make
 * every following request fail.
 */
export const repairHistory = (history: ChatMessage[]): ChatMessage[] => {
  const repaired: ChatMessage[] = [];
  for (let i = 0; i < history.length; i++) {
    const message = history[i];
    if (message.role === "tool") continue; // consumed with its assistant message below
    repaired.push(message);
    if (message.role !== "assistant" || !message.tool_calls?.length) continue;
    const results = new Map<string, ChatMessage>();
    while (history[i + 1]?.role === "tool") {
      const result = history[++i] as Extract<ChatMessage, { role: "tool" }>;
      results.set(result.tool_call_id, result);
    }
    for (const call of message.tool_calls) {
      repaired.push(results.get(call.id) ?? { role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: "Action interrompue avant son résultat." }) });
    }
  }
  return repaired;
};

/** Characters of earlier conversation sent with each call (~50k tokens); the current turn is never cut. */
export const HISTORY_BUDGET_CHARS = 200_000;
/** Earlier tool results and inlined files are shortened to this; the current turn keeps them whole. */
const OLD_PART_CHARS = 4_000;
const ATTACHMENT_NOTE = "<pièce-jointe ";

/**
 * Attachments are sent to the model once, with the message that brings them: what is stored, and
 * earlier messages sent again, keep a note instead of the base64 file (and a shortened text file).
 */
export const withoutAttachments = (message: ChatMessage): ChatMessage => {
  if (message.role !== "user" || typeof message.content === "string") return message;
  return {
    ...message,
    content: message.content.map((part): ContentPart => {
      if (part.type === "image_url") return { type: "text", text: `${ATTACHMENT_NOTE}type="image">envoyée dans ce message, plus disponible</pièce-jointe>` };
      if (part.type === "file") return { type: "text", text: `${ATTACHMENT_NOTE}nom="${part.file.filename.replace(/"/g, "'")}">envoyée dans ce message, plus disponible</pièce-jointe>` };
      if (part.text.startsWith("<fichier ") && part.text.length > OLD_PART_CHARS) return { type: "text", text: `${part.text.slice(0, OLD_PART_CHARS)}\n[… tronqué]\n</fichier>` };
      if (part.text.startsWith("<page ") && part.text.length > OLD_PART_CHARS) return { type: "text", text: `${part.text.slice(0, OLD_PART_CHARS)}\n[… tronqué : read_page pour la suite]\n</page>` };
      return part;
    }),
  };
};

/** Earlier messages as sent to the model: repaired, lightened, then cut to the budget from the oldest. */
export const compactHistory = (history: ChatMessage[], budget = HISTORY_BUDGET_CHARS): ChatMessage[] => {
  const light = repairHistory(history).map((message) =>
    message.role === "tool" && message.content.length > OLD_PART_CHARS
      ? { ...message, content: `${message.content.slice(0, OLD_PART_CHARS)}… [résultat tronqué]` }
      : withoutAttachments(message),
  );
  let start = light.length;
  for (let total = 0, i = light.length - 1; i >= 0; i--) {
    total += JSON.stringify(light[i]).length;
    if (total > budget) break;
    start = i;
  }
  // Start on a user message: no tool result without its call, no reply without its question.
  while (start < light.length && light[start].role !== "user") start++;
  return light.slice(start);
};

/**
 * Runs one user turn: stores the user message, then alternates model calls and
 * tool calls until the model answers without tools (or MAX_STEPS is reached).
 * Every message is persisted as it is produced, so a failure keeps the history valid.
 */
export const runTurn = async ({
  conversationId,
  page,
  userMessage,
  attachmentNames,
  ctx,
  config,
  emit = () => {},
  signal,
}: {
  conversationId: number;
  page: { id: number; title: string; type: string } | null;
  userMessage: Extract<ChatMessage, { role: "user" }>;
  attachmentNames: string[];
  ctx: ToolContext;
  config: AiConfig;
  emit?: (event: TurnEvent) => void;
  signal?: AbortSignal;
}) => {
  const history = await prisma.aiMessage.findMany({ where: { conversationId }, orderBy: { id: "asc" } });
  const messages: ChatMessage[] = [
    { role: "system", content: buildSystemPrompt(page) },
    ...compactHistory(history.map((row) => row.data as unknown as ChatMessage)),
    userMessage,
  ];

  const usage = { tokensIn: 0, tokensOut: 0, cost: 0 };
  const addUsage = (call: Usage) => {
    usage.tokensIn += call.tokensIn;
    usage.tokensOut += call.tokensOut;
    usage.cost += call.cost;
  };

  const save = (message: ChatMessage, summary: string | null = null) =>
    prisma.aiMessage.create({
      data: { conversationId, role: message.role as AiRole, data: message as unknown as Prisma.InputJsonValue, summary },
    });

  await save(withoutAttachments(userMessage), attachmentNames.length ? attachmentNames.join("\n") : null);

  for (let step = 0; step < MAX_STEPS; step++) {
    const reply = await chatCompletion(config, messages, toolDefinitions, { onText: (text) => emit({ type: "text", text }), onUsage: addUsage, signal });
    messages.push(reply);
    await save(reply);
    if (!reply.tool_calls?.length) return usage;
    for (const call of reply.tool_calls) {
      emit({ type: "tool", name: call.function.name });
      const result = await runTool(call.function.name, call.function.arguments, ctx);
      emit({ type: "action", summary: result.summary, ok: result.ok });
      const toolMessage: ChatMessage = { role: "tool", tool_call_id: call.id, content: JSON.stringify(result.output) };
      messages.push(toolMessage);
      await save(toolMessage, result.summary);
    }
  }
  await save({ role: "assistant", content: "J’ai atteint la limite d’actions pour ce message. Dis « continue » pour que je poursuive." });
  return usage;
};

/** A short title (a few words) for a conversation, from its first message. */
export const conversationTitle = async (config: AiConfig, firstMessage: string, signal?: AbortSignal) => {
  const answer = await completeText(config, [
    {
      role: "system",
      content: "Donne un titre court (2 à 6 mots, en français, sans guillemets ni ponctuation finale) qui résume la demande de l’utilisateur. Réponds uniquement par le titre.",
    },
    { role: "user", content: firstMessage.slice(0, 2_000) },
  ], { maxTokens: 30, signal });
  const title = answer.split("\n").map((line) => line.trim()).find(Boolean)?.replace(/^["«“'*#\s]+|["»”'*.\s]+$/g, "").slice(0, 80) ?? "";
  return title.length >= 2 ? title : null;
};

/** Pages mentioned with @ in a message, at most this many. */
export const MAX_MENTIONED_PAGES = 5;
const MENTIONED_PAGE_CHARS = 20_000;

/** Content of the pages mentioned in a message, given to the model with it. */
export const mentionedPageParts = async (pageIds: unknown): Promise<{ parts: ContentPart[]; names: string[] }> => {
  const ids = Array.isArray(pageIds) ? [...new Set(pageIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, MAX_MENTIONED_PAGES) : [];
  if (!ids.length) return { parts: [], names: [] };
  const pages = await prisma.document.findMany({ where: { id: { in: ids }, deleted_at: null }, select: { id: true, title: true, type: true, text: true } });
  const ordered = ids.map((id) => pages.find((page) => page.id === id)).filter((page): page is NonNullable<typeof page> => Boolean(page));
  return {
    parts: ordered.map((page) => ({
      type: "text" as const,
      text: `<page id="${page.id}" titre="${(page.title || "Sans titre").replace(/"/g, "'")}" type="${page.type}">\n${page.text.slice(0, MENTIONED_PAGE_CHARS)}${page.text.length > MENTIONED_PAGE_CHARS ? "\n[… tronqué : read_page pour la suite]" : ""}\n</page>`,
    })),
    names: ordered.map((page) => `@${page.title || "Sans titre"}`),
  };
};
