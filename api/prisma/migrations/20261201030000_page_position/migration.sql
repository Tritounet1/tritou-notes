-- AlterTable
ALTER TABLE "Document" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

-- Existing pages keep their current order (creation date) among their siblings.
UPDATE "Document" AS d
SET "position" = ordered.rank
FROM (
  SELECT "id", ROW_NUMBER() OVER (
    PARTITION BY COALESCE("parentId", 0), CASE WHEN "parentId" IS NULL THEN COALESCE("folderId", 0) ELSE 0 END
    ORDER BY "created_at", "id"
  ) - 1 AS rank
  FROM "Document"
) AS ordered
WHERE d."id" = ordered."id";
