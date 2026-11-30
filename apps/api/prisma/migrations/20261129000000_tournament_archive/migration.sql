ALTER TABLE "Tournament" ADD COLUMN "archivedAt" TIMESTAMP(3);
CREATE INDEX "Tournament_archivedAt_idx" ON "Tournament"("archivedAt");
