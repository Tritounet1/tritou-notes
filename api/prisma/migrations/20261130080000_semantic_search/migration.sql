-- Page passages with embeddings (semantic search).
ALTER TABLE "Settings" ADD COLUMN     "aiEmbeddingModel" TEXT;
CREATE TABLE "PageChunk" (
    "id" SERIAL NOT NULL,
    "documentId" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PageChunk_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PageChunk_documentId_idx" ON "PageChunk"("documentId");
ALTER TABLE "PageChunk" ADD CONSTRAINT "PageChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
