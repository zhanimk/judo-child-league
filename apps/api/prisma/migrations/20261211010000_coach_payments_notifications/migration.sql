ALTER TABLE "CoachApplication" ADD COLUMN "rowReviews" JSONB NOT NULL DEFAULT '{}';
CREATE TABLE "CoachPaymentRequest" (
 "id" TEXT PRIMARY KEY, "applicationId" TEXT NOT NULL REFERENCES "CoachApplication"("id") ON DELETE CASCADE,
 "amountTenge" INTEGER NOT NULL CHECK ("amountTenge" > 0), "targetAmount" INTEGER NOT NULL, "paidBefore" INTEGER NOT NULL,
 "conditions" JSONB NOT NULL, "status" TEXT NOT NULL DEFAULT 'REQUESTED', "note" TEXT NOT NULL DEFAULT '',
 "createdById" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CoachPaymentRequest_applicationId_createdAt_idx" ON "CoachPaymentRequest"("applicationId", "createdAt");
CREATE UNIQUE INDEX "CoachPaymentRequest_one_open" ON "CoachPaymentRequest"("applicationId") WHERE "status" IN ('REQUESTED','CHECKING');
CREATE TABLE "CoachPaymentReceipt" (
 "id" TEXT PRIMARY KEY, "requestId" TEXT NOT NULL REFERENCES "CoachPaymentRequest"("id") ON DELETE CASCADE,
 "bytes" BYTEA NOT NULL, "mime" TEXT NOT NULL, "uploadedById" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CoachPaymentReceipt_requestId_createdAt_idx" ON "CoachPaymentReceipt"("requestId", "createdAt");
CREATE TABLE "CoachNotification" (
 "id" TEXT PRIMARY KEY, "applicationId" TEXT NOT NULL REFERENCES "CoachApplication"("id") ON DELETE CASCADE,
 "userId" TEXT NOT NULL, "kind" TEXT NOT NULL, "message" TEXT NOT NULL DEFAULT '', "data" JSONB NOT NULL,
 "readAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CoachNotification_userId_createdAt_idx" ON "CoachNotification"("userId", "createdAt");
CREATE INDEX "CoachNotification_userId_readAt_idx" ON "CoachNotification"("userId", "readAt");
