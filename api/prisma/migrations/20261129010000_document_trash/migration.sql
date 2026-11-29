-- Trash: pages are moved there before being deleted for good (after 30 days).
ALTER TABLE "Document" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "Document" ADD COLUMN "trashRootId" INTEGER;
CREATE INDEX "Document_deleted_at_idx" ON "Document"("deleted_at");
CREATE INDEX "Document_trashRootId_idx" ON "Document"("trashRootId");
