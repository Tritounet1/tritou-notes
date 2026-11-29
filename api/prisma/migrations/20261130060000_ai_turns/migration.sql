-- What each assistant reply changed (undo).
CREATE TABLE "AiTurn" (
    "id" SERIAL NOT NULL,
    "conversationId" INTEGER NOT NULL,
    "afterMessageId" INTEGER NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changes" JSONB NOT NULL,
    "undone_at" TIMESTAMP(3),
    CONSTRAINT "AiTurn_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiTurn_conversationId_idx" ON "AiTurn"("conversationId");
ALTER TABLE "AiTurn" ADD CONSTRAINT "AiTurn_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
