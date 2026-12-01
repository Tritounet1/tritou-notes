import { nextPosition } from "../services/documentService";
import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import { reviseDocument } from "../utils/documentRevision";
import { httpError, notFound } from "../utils/httpError";
import { dailyTitle, findTemplate, longDate, templateList } from "../utils/pageTemplates";
import { linkDatabase, syncDatabase } from "../services/databaseFeedService";

// Page templates and the page of the day (a sub-page of "Journal").

export const JOURNAL_TITLE = "Journal";

export const getTemplates = (_req: Request, res: Response) => {
  res.json(templateList());
};

/** Fills an empty page with a template of its type (a version is kept, like any edit). */
export const applyTemplate = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const id = parseInt(req.params.id, 10);
    const template = findTemplate(req.body?.template);
    if (!template) throw httpError("Modèle inconnu.");
    const page = await prisma.document.findFirst({ where: { id, deleted_at: null } });
    if (!page) throw notFound("Document introuvable");
    if (page.type !== template.type) throw httpError("Ce modèle ne correspond pas au type de la page.");
    const empty = page.type === "TODO" ? !/"title"/.test(page.text) : !page.text.trim();
    if (!empty) throw httpError("La page n’est pas vide : un modèle ne remplace pas un contenu.", 409);
    const updated = await reviseDocument(id, req.user.id, { text: template.content(longDate()), ...(!page.icon && { icon: template.icon }) });
    res.json(updated);
  } catch (error) {
    next(error);
  }
};

/** Finds or creates today's journal page (under the "Journal" page, created if needed). */
export const openDailyPage = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authorId = req.user.id;
    const owner = { author: { connect: { id: authorId } }, lastEditor: { connect: { id: authorId } } };
    let journal = await prisma.document.findFirst({ where: { title: JOURNAL_TITLE, type: "TEXT", parentId: null, deleted_at: null }, orderBy: { id: "asc" } });
    journal ??= await prisma.document.create({ data: { title: JOURNAL_TITLE, type: "TEXT", icon: "📓", text: "Une page par jour, créée depuis « Page du jour ».", position: await nextPosition(null, null), ...owner } });
    const title = dailyTitle();
    const existing = await prisma.document.findFirst({ where: { parentId: journal.id, title, deleted_at: null } });
    if (existing) {
      res.json({ id: existing.id, created: false });
      return;
    }
    const template = findTemplate("journal")!;
    const page = await prisma.document.create({
      data: { title, type: "TEXT", icon: template.icon, text: template.content(longDate()), position: await nextPosition(journal.id, null), parent: { connect: { id: journal.id } }, ...owner },
    });
    // The journal lists its days, like any sub-page.
    await reviseDocument(journal.id, authorId, { text: `${journal.text.trimEnd()}\n\n::page[${page.id}]::` }).catch(() => undefined);
    res.status(201).json({ id: page.id, created: true });
  } catch (error) {
    next(error);
  }
};

/** Links a database page to a scheduler ({ schedulerId }, null to unlink) and pulls its results. */
export const linkDatabaseRoute = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    const raw = req.body?.schedulerId;
    const schedulerId = raw === null ? null : Number(raw);
    if (schedulerId !== null && !Number.isSafeInteger(schedulerId)) throw httpError("Planificateur invalide.");
    res.json(await linkDatabase(parseInt(req.params.id, 10), schedulerId, req.user.id));
  } catch (error) {
    next(error);
  }
};

/** Pulls the linked scheduler's latest results into the database now. */
export const syncDatabaseRoute = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    res.json(await syncDatabase(parseInt(req.params.id, 10), req.user.id));
  } catch (error) {
    next(error);
  }
};
