-- Monthly AI token budgets and usage.
ALTER TABLE "Settings" ADD COLUMN     "aiMonthlyTokens" INTEGER;
ALTER TABLE "User" ADD COLUMN     "aiMonthlyTokens" INTEGER;
CREATE TABLE "AiUsageMonth" (
    "userId" INTEGER NOT NULL,
    "month" TEXT NOT NULL,
    "tokens_in" INTEGER NOT NULL DEFAULT 0,
    "tokens_out" INTEGER NOT NULL DEFAULT 0,
    "cost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "alerted" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AiUsageMonth_pkey" PRIMARY KEY ("userId","month")
);
ALTER TABLE "AiUsageMonth" ADD CONSTRAINT "AiUsageMonth_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
