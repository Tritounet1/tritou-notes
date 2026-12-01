import { randomUUID } from "node:crypto";
import { prisma } from "../config/prismaClient";
import { fetchPublicPage, getLinkPreview } from "../utils/linkPreview";
import { MAX_IMAGE_SIZE, prepareImage, storeImage } from "../utils/documentImageStorage";
import { agenda } from "../services/todoService";
import { semanticSearch } from "../services/semanticService";
import { createCard } from "../services/flashcardService";
import { COVER_PRESETS, reviseDocument } from "../utils/documentRevision";
import { todayIn } from "../utils/todos";
import { splitTitleEmoji } from "../utils/titleEmoji";
import { count, label, positiveInt, requirePermission, string, ToolError, type Tool } from "./toolKit";

// Agenda of tasks, page appearance, version history and notifications.

const findPage = async (value: unknown) => {
  const page = await prisma.document.findFirst({ where: { id: positiveInt(value, "page"), deleted_at: null } });
  if (!page) throw new ToolError(`La page ${value} n’existe pas (ou est dans la corbeille).`);
  return page;
};

/** Revision errors (invalid icon, cover…) become tool errors the model can read. */
const asToolError = (error: unknown): never => {
  if (error instanceof Error && (error as { status?: number }).status === 400) throw new ToolError(error.message);
  throw error;
};

const LINK_MODES = ["embed", "preview", "url"] as const;
const YOUTUBE_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"];

/** A web link block as the editor stores it (app/src/utils/webLinks.ts): ::link[<JSON>]:: on its own line. */
export const webLinkBlock = async (url: string, mode?: string) => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ToolError(`URL invalide : ${url}`);
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || url.length > 2048 || /[\s<>]/.test(url)) throw new ToolError(`URL refusée : ${url}`);
  const chosen = mode ?? (YOUTUBE_HOSTS.includes(parsed.hostname.toLowerCase()) ? "embed" : "preview");
  if (!(LINK_MODES as readonly string[]).includes(chosen)) throw new ToolError("`mode` doit valoir embed, preview ou url.");
  // Title, description and image of the card (a missing preview keeps the bare link).
  const preview = chosen === "url" ? null : await getLinkPreview(parsed.href).catch(() => null);
  const data = { id: randomUUID(), url: parsed.href, mode: chosen, ...(preview && Object.fromEntries(Object.entries(preview).filter(([, value]) => typeof value === "string" && value))) };
  return { block: `::link[${encodeURIComponent(JSON.stringify(data))}]::`, title: preview?.title ?? null, mode: chosen };
};

/** A block on its own line, in place of an exact passage (found once) or at the end of the text. */
export const insertBlock = (text: string, block: string, replaceText?: unknown) => {
  if (replaceText === undefined) return `${text}${text && !text.endsWith("\n") ? "\n\n" : ""}${block}\n`;
  const search = string(replaceText, "replace_text");
  const count = text.split(search).length - 1;
  if (count !== 1) throw new ToolError(count === 0 ? "`replace_text` est introuvable : relis la page et copie le passage exact." : `\`replace_text\` apparaît ${count} fois : ajoute du contexte.`);
  const at = text.indexOf(search);
  const before = text.slice(0, at);
  const after = text.slice(at + search.length);
  return `${before}${before && !before.endsWith("\n") ? "\n" : ""}${block}${after && !after.startsWith("\n") ? "\n" : ""}${after}`;
};

export const pageExtraTools: Record<string, Tool> = {
  add_flashcards: {
    definition: {
      name: "add_flashcards",
      description:
        "Ajoute des cartes de révision (question / réponse) à une page, pour l’utilisateur : elles apparaissent dans « Réviser » (répétition espacée). " +
        "Questions courtes et précises, une notion par carte ; réponses en une à trois phrases.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer", description: "Page dont les cartes parlent" },
          cards: { type: "array", items: { type: "object", properties: { question: { type: "string" }, answer: { type: "string" } }, required: ["question", "answer"] } },
        },
        required: ["id", "cards"],
      },
    },
    run: async ({ id, cards }, ctx) => {
      const page = await findPage(id);
      if (!Array.isArray(cards) || !cards.length || cards.length > 100) throw new ToolError("`cards` : 1 à 100 cartes.");
      let created = 0;
      for (const card of cards) {
        await createCard(ctx.userId, { documentId: page.id, question: card?.question, answer: card?.answer }).catch((error: Error) => {
          throw new ToolError(error.message);
        });
        created += 1;
      }
      return { output: { ok: true, created }, summary: `${created} carte${created > 1 ? "s" : ""} de révision ajoutée${created > 1 ? "s" : ""} à ${label(page.title)}` };
    },
  },

  upload_image: {
    definition: {
      name: "upload_image",
      description:
        "Télécharge une image depuis une URL publique (JPEG, PNG, WebP, GIF ; 10 Mo au plus) et l’insère dans une page texte, hébergée par Tritou Notes (elle ne dépend plus du site d’origine). " +
        "Avec `replace_text` (passage exact présent une fois, ex. « 🖼️ Image Notion »), l’image le remplace ; sinon elle est ajoutée à la fin.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer", description: "Page texte" },
          url: { type: "string", description: "URL https de l’image" },
          alt: { type: "string", description: "Texte alternatif (description courte)" },
          caption: { type: "string", description: "Légende affichée sous l’image" },
          width: { type: "integer", description: "Largeur en % de la page (25 à 100, 100 par défaut)" },
          replace_text: { type: "string" },
        },
        required: ["id", "url"],
      },
    },
    run: async ({ id, url, alt, caption, width, replace_text }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPage(id);
      if (page.type !== "TEXT") throw new ToolError("Les images ne s’insèrent que dans une page texte.");
      const size = width === undefined ? 100 : Number(width);
      if (!Number.isInteger(size) || size < 25 || size > 100) throw new ToolError("`width` doit être entre 25 et 100.");
      const altText = alt === undefined ? "" : string(alt, "alt", { allowEmpty: true }).slice(0, 255);
      const captionText = caption === undefined ? "" : string(caption, "caption", { allowEmpty: true }).slice(0, 500);
      // Placed first: a wrong replace_text fails before anything is downloaded or stored.
      const imageId = randomUUID();
      const block = `::image[${encodeURIComponent(JSON.stringify({ id: imageId, caption: captionText, alt: altText, width: size }))}]::`;
      const text = insertBlock(page.text, block, replace_text);
      let fetched: Awaited<ReturnType<typeof fetchPublicPage>>;
      try {
        fetched = await fetchPublicPage(string(url, "url").trim(), AbortSignal.timeout(20_000), 0, MAX_IMAGE_SIZE);
      } catch (error) {
        throw new ToolError(`Image inaccessible : ${error instanceof Error ? error.message : "erreur réseau"}`);
      }
      if (fetched.truncated) throw new ToolError("L’image dépasse 10 Mo.");
      // Re-encoded (and so checked): only real raster images get through.
      const prepared = await prepareImage(fetched.data).catch((error: Error) => {
        throw new ToolError(error.message);
      });
      await storeImage(page.id, imageId, prepared.data);
      const filename = (new URL(fetched.url).pathname.split("/").pop() || "image").slice(0, 255);
      await prisma.documentImage.create({ data: { id: imageId, documentId: page.id, filename, mimeType: prepared.mimeType, size: prepared.data.length, width: prepared.width, height: prepared.height } });
      await reviseDocument(page.id, ctx.userId, { text }, { expectedLastUpdate: page.last_update }).catch(asToolError);
      ctx.changed.add(page.id);
      return { output: { ok: true, imageId, width: prepared.width, height: prepared.height }, summary: `Image ajoutée à ${label(page.title)}` };
    },
  },

  add_link_block: {
    definition: {
      name: "add_link_block",
      description:
        "Insère un lien web riche dans une page texte : mode `embed` = lecteur intégré (vidéo YouTube jouable dans la page, ou la page web elle-même), " +
        "`preview` = carte avec image, titre et description (récupérés automatiquement), `url` = simple lien. Par défaut : embed pour YouTube, preview sinon. " +
        "Avec `replace_text` (passage exact, présent une seule fois, ex. un lien Markdown `[Vidéo](https://…)` ou une ligne d’URL), le bloc le remplace ; sinon il est ajouté à la fin.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer", description: "Page texte" },
          url: { type: "string" },
          mode: { type: "string", enum: [...LINK_MODES] },
          replace_text: { type: "string", description: "Texte exact à remplacer par le bloc (optionnel)" },
        },
        required: ["id", "url"],
      },
    },
    run: async ({ id, url, mode, replace_text }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPage(id);
      if (page.type !== "TEXT") throw new ToolError("Les liens riches ne s’insèrent que dans une page texte.");
      const { block, title, mode: chosen } = await webLinkBlock(string(url, "url").trim(), mode === undefined ? undefined : String(mode));
      const text = insertBlock(page.text, block, replace_text);
      await reviseDocument(page.id, ctx.userId, { text }, { expectedLastUpdate: page.last_update }).catch(asToolError);
      ctx.changed.add(page.id);
      return { output: { ok: true, mode: chosen, title }, summary: `Lien ajouté à ${label(page.title)}${title ? ` : ${title}` : ""}` };
    },
  },

  semantic_search: {
    definition: {
      name: "semantic_search",
      description:
        "Cherche dans toutes les pages par le SENS (embeddings), pas par mots exacts : pour répondre à une question sur l’espace (« qu’avons-nous décidé pour… »), trouver des notes sur un sujet formulé autrement. " +
        "Renvoie les pages les plus proches avec leur passage le plus pertinent ; lis-les avec read_page si besoin. Si la recherche sémantique n’est pas activée, utilise search_pages.",
      parameters: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", description: "8 par défaut, 15 au plus" } }, required: ["query"] },
    },
    run: async ({ query, limit }) => {
      const text = typeof query === "string" ? query.trim() : "";
      if (!text) throw new ToolError("`query` est requis.");
      const hits = await semanticSearch(text, Math.min(15, Math.max(1, typeof limit === "number" ? Math.trunc(limit) : 8)));
      if (hits === null) throw new ToolError("La recherche sémantique n’est pas activée (Paramètres › Intelligence artificielle) : utilise search_pages.");
      return { output: hits, summary: `Recherche par le sens « ${text.slice(0, 60)} » : ${count(hits.length, "page")}` };
    },
  },

  list_agenda: {
    definition: {
      name: "list_agenda",
      description:
        "Tâches ouvertes de toutes les listes TODO qui ont une échéance ou une priorité haute (comme la vue « Aujourd’hui ») : " +
        "page, tâche, tâche parente, échéance, priorité. `today` est la date du jour dans le fuseau de l’espace.",
      parameters: { type: "object", properties: {} },
    },
    run: async () => {
      const items = await agenda();
      const today = todayIn();
      const output = items
        .map((item) => ({
          pageId: item.documentId,
          page: item.pageTitle,
          todoId: item.todo.id,
          title: item.todo.title,
          parent: item.parentTitle,
          due: item.todo.due ?? null,
          priority: item.todo.priority ?? null,
          remind: item.todo.remind === true,
          overdue: Boolean(item.todo.due && item.todo.due.slice(0, 10) < today),
        }))
        .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
      return { output: { today, tasks: output }, summary: `${count(output.length, "tâche")} à l’agenda` };
    },
  },

  set_page_appearance: {
    definition: {
      name: "set_page_appearance",
      description:
        `Change l’icône (un emoji) et/ou la couverture d’une page. Couverture : un motif (${COVER_PRESETS.join(", ")}) ou une image https ; null retire l’icône ou la couverture. ` +
        "`from_title: true` : l’emoji au début du titre (« 🎸 Guitare ») devient l’icône et est retiré du titre (pages importées).",
      parameters: {
        type: "object",
        properties: {
          id: { type: "integer" },
          icon: { type: ["string", "null"], description: "Un emoji, ou null" },
          cover: { type: ["string", "null"], description: "Motif, URL https, ou null" },
          from_title: { type: "boolean", description: "Prendre l’emoji du début du titre comme icône" },
        },
        required: ["id"],
      },
    },
    run: async ({ id, icon, cover, from_title }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPage(id);
      const split = from_title === true ? splitTitleEmoji(page.title) : null;
      if (from_title === true && !split) throw new ToolError(`Le titre « ${page.title} » ne commence pas par un emoji.`);
      if (icon === undefined && cover === undefined && !split) throw new ToolError("Indique `icon`, `cover` ou `from_title`.");
      const changes = { ...(split && { icon: split.emoji, title: split.rest }), ...(icon !== undefined && { icon }), ...(cover !== undefined && { cover }) };
      const updated = await reviseDocument(page.id, ctx.userId, changes).catch(asToolError);
      ctx.changed.add(page.id);
      ctx.treeChanged = true;
      return { output: { ok: true, title: updated.title, icon: updated.icon, cover: updated.cover }, summary: `Apparence de ${label(updated.title)} modifiée` };
    },
  },

  list_versions: {
    definition: {
      name: "list_versions",
      description:
        "Liste les versions enregistrées d’une page (les plus récentes d’abord) : id, date, auteur, titre et début du contenu. " +
        "Chaque version garde le contenu d’avant une modification : restore_version y revient.",
      parameters: { type: "object", properties: { id: { type: "integer" }, limit: { type: "integer", description: "20 par défaut, 50 au plus" } }, required: ["id"] },
    },
    run: async ({ id, limit }) => {
      const page = await findPage(id);
      const take = Math.min(50, Math.max(1, typeof limit === "number" ? Math.trunc(limit) : 20));
      const versions = await prisma.documentHistory.findMany({
        where: { documentId: page.id },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        take,
        select: { id: true, created_at: true, title: true, text: true, name: true, author: { select: { username: true } } },
      });
      return {
        output: versions.map((version) => ({
          id: version.id,
          name: version.name,
          created_at: version.created_at,
          author: version.author?.username ?? null,
          title: version.title,
          preview: version.text.slice(0, 200),
          length: version.text.length,
        })),
        summary: `${count(versions.length, "version")} de ${label(page.title)}`,
      };
    },
  },

  restore_version: {
    definition: {
      name: "restore_version",
      description:
        "Remet une page dans l’état d’une version (titre et contenu ; id venant de list_versions). " +
        "L’état actuel est lui-même gardé comme version : l’opération reste annulable.",
      parameters: { type: "object", properties: { id: { type: "integer", description: "Id de la page" }, versionId: { type: "integer" } }, required: ["id", "versionId"] },
    },
    run: async ({ id, versionId }, ctx) => {
      requirePermission(ctx, "modifyDocument");
      const page = await findPage(id);
      const version = await prisma.documentHistory.findFirst({ where: { id: positiveInt(versionId, "version"), documentId: page.id } });
      if (!version) throw new ToolError(`La version ${versionId} n’appartient pas à la page ${page.id}.`);
      await reviseDocument(page.id, ctx.userId, { title: version.title, text: version.text });
      ctx.changed.add(page.id);
      if (version.title !== page.title) ctx.treeChanged = true;
      const when = version.created_at.toLocaleString("fr-FR", { timeZone: "Europe/Paris" });
      return { output: { ok: true }, summary: `${label(page.title)} restaurée à la version du ${when}` };
    },
  },

  list_notifications: {
    definition: {
      name: "list_notifications",
      description: "Notifications de l’utilisateur (alertes de scraping, échecs de planificateurs, rappels de tâches…), les plus récentes d’abord.",
      parameters: { type: "object", properties: { unreadOnly: { type: "boolean" }, limit: { type: "integer", description: "20 par défaut, 50 au plus" } } },
    },
    run: async ({ unreadOnly, limit }, ctx) => {
      const take = Math.min(50, Math.max(1, typeof limit === "number" ? Math.trunc(limit) : 20));
      const notifications = await prisma.notification.findMany({
        where: { userId: ctx.userId, ...(unreadOnly === true && { read_at: null }) },
        orderBy: { created_at: "desc" },
        take,
        select: { id: true, title: true, body: true, link: true, read_at: true, created_at: true },
      });
      return { output: notifications.map(({ read_at, ...rest }) => ({ ...rest, read: read_at !== null })), summary: `${count(notifications.length, "notification")}` };
    },
  },
};
