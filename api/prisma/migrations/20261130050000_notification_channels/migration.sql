-- Telegram, Discord and webhook channels for notifications.
CREATE TYPE "ChannelType" AS ENUM ('TELEGRAM', 'DISCORD', 'WEBHOOK');
CREATE TABLE "NotificationChannel" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "type" "ChannelType" NOT NULL,
    "name" TEXT NOT NULL,
    "config" TEXT NOT NULL,
    "events" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NotificationChannel_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "NotificationChannel_userId_idx" ON "NotificationChannel"("userId");
ALTER TABLE "NotificationChannel" ADD CONSTRAINT "NotificationChannel_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
