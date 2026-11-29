-- Starred pages and last visits per user.
CREATE TABLE "DocumentFavorite" (
    "userId" INTEGER NOT NULL,
    "documentId" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentFavorite_pkey" PRIMARY KEY ("userId","documentId")
);
CREATE TABLE "DocumentVisit" (
    "userId" INTEGER NOT NULL,
    "documentId" INTEGER NOT NULL,
    "visited_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentVisit_pkey" PRIMARY KEY ("userId","documentId")
);
CREATE INDEX "DocumentFavorite_documentId_idx" ON "DocumentFavorite"("documentId");
CREATE INDEX "DocumentVisit_userId_visited_at_idx" ON "DocumentVisit"("userId", "visited_at");
CREATE INDEX "DocumentVisit_documentId_idx" ON "DocumentVisit"("documentId");
ALTER TABLE "DocumentFavorite" ADD CONSTRAINT "DocumentFavorite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentFavorite" ADD CONSTRAINT "DocumentFavorite_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentVisit" ADD CONSTRAINT "DocumentVisit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentVisit" ADD CONSTRAINT "DocumentVisit_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
