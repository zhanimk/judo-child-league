ALTER TABLE "Contest" ADD COLUMN "replayPriority" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "ContestAttempt" (
  "id" TEXT NOT NULL,
  "contestId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "actorId" TEXT NOT NULL,
  "commandId" TEXT NOT NULL,
  "whiteEntryId" TEXT,
  "blueEntryId" TEXT,
  "winnerEntryId" TEXT,
  "resultReason" TEXT,
  "endedAt" TIMESTAMP(3),
  "confirmedAt" TIMESTAMP(3),
  "state" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContestAttempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ContestAttempt_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "Contest"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ContestAttempt_contestId_revision_key" ON "ContestAttempt"("contestId", "revision");
CREATE INDEX "ContestAttempt_whiteEntryId_endedAt_idx" ON "ContestAttempt"("whiteEntryId", "endedAt");
CREATE INDEX "ContestAttempt_blueEntryId_endedAt_idx" ON "ContestAttempt"("blueEntryId", "endedAt");
