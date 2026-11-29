-- Scraping alerts and in-app notifications.
CREATE TYPE "AlertOperator" AS ENUM ('BELOW', 'ABOVE', 'CHANGES', 'CONTAINS');

CREATE TABLE "SchedulerAlert" (
    "id" SERIAL NOT NULL,
    "schedulerId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "field" TEXT NOT NULL,
    "operator" "AlertOperator" NOT NULL,
    "value" TEXT,
    "email" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_state" JSONB,
    "last_triggered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SchedulerAlert_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SchedulerAlert_schedulerId_idx" ON "SchedulerAlert"("schedulerId");
CREATE INDEX "SchedulerAlert_userId_idx" ON "SchedulerAlert"("userId");
ALTER TABLE "SchedulerAlert" ADD CONSTRAINT "SchedulerAlert_schedulerId_fkey" FOREIGN KEY ("schedulerId") REFERENCES "ScrapingScheduler"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchedulerAlert" ADD CONSTRAINT "SchedulerAlert_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Notification" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "link" TEXT,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Notification_userId_read_at_idx" ON "Notification"("userId", "read_at");
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
