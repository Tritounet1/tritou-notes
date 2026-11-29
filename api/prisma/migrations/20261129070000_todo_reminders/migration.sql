-- Reminders sent for to-do tasks.
CREATE TABLE "TodoReminder" (
    "id" SERIAL NOT NULL,
    "documentId" INTEGER NOT NULL,
    "todoId" TEXT NOT NULL,
    "due" TEXT NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TodoReminder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TodoReminder_documentId_todoId_due_key" ON "TodoReminder"("documentId", "todoId", "due");
ALTER TABLE "TodoReminder" ADD CONSTRAINT "TodoReminder_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
