-- Model chosen per conversation, and the tokens / cost it used.
ALTER TABLE "Conversation" ADD COLUMN "model" TEXT;
ALTER TABLE "Conversation" ADD COLUMN "tokens_in" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Conversation" ADD COLUMN "tokens_out" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Conversation" ADD COLUMN "cost" DOUBLE PRECISION NOT NULL DEFAULT 0;
