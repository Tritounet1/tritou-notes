-- Runs in a row a scheduler URL failed (after retries), to notify after several.
ALTER TABLE "InstanceScrape" ADD COLUMN "consecutive_failures" INTEGER NOT NULL DEFAULT 0;
