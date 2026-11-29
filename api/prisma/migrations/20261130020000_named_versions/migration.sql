-- Named versions of a page (kept when old versions are pruned).
ALTER TABLE "DocumentHistory" ADD COLUMN "name" TEXT;
