import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prismaClient";
import { deleteScheduler, runSchedulerNow, schedulerPreview, updateScheduler } from "../services/schedulerService";
import { cronRunsAround, recentRuns, RECENT_RUNS } from "../utils/schedulerRuns";

export const createScrapingScheduler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { title, description } = req.body;
    const user = await prisma.user.findFirst({ where: { id: req.user.id } });

    if (!user) {
      throw new Error("Utilisateur introuvable");
    }
    // Access is checked by the route (modifyScraperStatus).

    const scrapingScheduler = await prisma.scrapingScheduler.create({
      data: {
        title: title,
        description: description,
      },
    });
    res.status(201).json(scrapingScheduler);
  } catch (error) {
    next(error);
  }
};

export const getScrapingScheduler = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const schedulers = await prisma.scrapingScheduler.findMany({
      include: {
        InstanceScrapes: { select: { url: true, status: true, last_update: true, response: true, consecutive_failures: true } },
        instanceScrapeHistories: {
          select: { status: true, created_at: true },
          orderBy: { created_at: "desc" },
          take: RECENT_RUNS,
        },
      },
    });
    const now = new Date();
    res.json(
      schedulers.map(({ InstanceScrapes, instanceScrapeHistories, ...scheduler }) => {
        const runs = recentRuns(InstanceScrapes, instanceScrapeHistories);
        const failing = InstanceScrapes.filter((instance) => instance.status === "ERROR");
        return {
          ...scheduler,
          recentRuns: runs,
          timeline: cronRunsAround(scheduler.cron_expression, now),
          // Health for the schedulers dashboard: failing URLs, longest failure streak, last errors.
          health: {
            urls: InstanceScrapes.length,
            failing: failing.length,
            streak: Math.max(0, ...InstanceScrapes.map((instance) => instance.consecutive_failures)),
            successRate: runs.length ? Math.round((runs.filter((run) => run.status === "FINISHED").length / runs.length) * 100) : null,
            errors: failing
              .sort((a, b) => b.last_update.getTime() - a.last_update.getTime())
              .slice(0, 3)
              .map((instance) => ({ url: instance.url, at: instance.last_update, error: String((instance.response as { error?: unknown } | null)?.error ?? "Erreur") })),
          },
        };
      }),
    );
  } catch (error) {
    next(error);
  }
};

export const getScrapingSchedulerById = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = parseInt(req.params.id, 10);
    const scrapingScheduler = await prisma.scrapingScheduler.findUnique({
      where: {
        id: id,
      },
      include: {
        InstanceScrapes: {
          orderBy: {
            created_at: "desc",
          },
        },
      },
    });
    if (!scrapingScheduler) {
      res.status(404).json({ message: "Planificateur introuvable" });
      return;
    }
    res.json(scrapingScheduler);
  } catch (error) {
    next(error);
  }
};

export const updateScrapingScheduler = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { title, description, status, cron_expression, display } = req.body;
    res.json(await updateScheduler(id, req.user.id, { title, description, status, cron_expression, display }));
  } catch (error) {
    next(error);
  }
};

export const getScrapingSchedulerPreview = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    res.json(await schedulerPreview(parseInt(req.params.id, 10)));
  } catch (error) {
    next(error);
  }
};

export const deleteScrapingScheduler = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const id = parseInt(req.params.id, 10);
    const deletedScrapingScheduler = await deleteScheduler(id);
    res.json(deletedScrapingScheduler);
  } catch (error) {
    next(error);
  }
};

/** "Lancer maintenant": runs every URL of the scheduler now (the worker takes it next). */
export const runScrapingScheduler = async (req: Request<Record<string, string>>, res: Response, next: NextFunction) => {
  try {
    res.status(202).json(await runSchedulerNow(parseInt(req.params.id, 10)));
  } catch (error) {
    next(error);
  }
};
