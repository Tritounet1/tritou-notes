-- How a scheduler's results are shown in pages (null = the scraper's display template).
ALTER TABLE "ScrapingScheduler" ADD COLUMN "display" JSONB;
