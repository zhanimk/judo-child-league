ALTER TABLE "User" ADD COLUMN "phone" TEXT, ADD COLUMN "phoneVerifiedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");
ALTER TABLE "Tournament" ADD COLUMN "registrationSettings" JSONB;
CREATE TABLE "CoachProfile" ("userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,"clubName" TEXT NOT NULL,"identityBytes" BYTEA,"identityMime" TEXT,"identityUploadedAt" TIMESTAMP(3),"revision" INTEGER NOT NULL DEFAULT 0,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE "PhoneVerification" ("id" TEXT PRIMARY KEY,"phone" TEXT NOT NULL,"purpose" TEXT NOT NULL,"actorId" TEXT,"addressHash" TEXT NOT NULL,"attempts" INTEGER NOT NULL DEFAULT 0,"expiresAt" TIMESTAMP(3) NOT NULL,"verifiedAt" TIMESTAMP(3),"consumedAt" TIMESTAMP(3),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "PhoneVerification_phone_createdAt_idx" ON "PhoneVerification"("phone","createdAt");
CREATE INDEX "PhoneVerification_addressHash_createdAt_idx" ON "PhoneVerification"("addressHash","createdAt");
CREATE TABLE "CoachApplication" ("id" TEXT PRIMARY KEY,"tournamentId" TEXT NOT NULL REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE,"coachId" TEXT REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,"createdById" TEXT NOT NULL,"coachName" TEXT NOT NULL,"clubName" TEXT NOT NULL,"source" TEXT NOT NULL,"status" TEXT NOT NULL DEFAULT 'DRAFT',"paymentStatus" TEXT NOT NULL DEFAULT 'UNPAID',"paymentReference" TEXT,"paymentNote" TEXT NOT NULL DEFAULT '',"paidAmount" INTEGER,"paidById" TEXT,"paidAt" TIMESTAMP(3),"rows" JSONB NOT NULL,"conditions" JSONB,"responsibility" JSONB,"submittedAt" TIMESTAMP(3),"revision" INTEGER NOT NULL DEFAULT 0,"reviewNote" TEXT NOT NULL DEFAULT '',"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "CoachApplication_paymentReference_key" ON "CoachApplication"("paymentReference");
CREATE INDEX "CoachApplication_tournamentId_status_idx" ON "CoachApplication"("tournamentId","status");
CREATE INDEX "CoachApplication_coachId_createdAt_idx" ON "CoachApplication"("coachId","createdAt");
CREATE TABLE "CoachRequest" ("id" TEXT PRIMARY KEY,"applicationId" TEXT NOT NULL REFERENCES "CoachApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE,"authorId" TEXT NOT NULL,"kind" TEXT NOT NULL,"description" TEXT NOT NULL,"status" TEXT NOT NULL DEFAULT 'PENDING',"resolution" TEXT NOT NULL DEFAULT '',"resolvedById" TEXT,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"resolvedAt" TIMESTAMP(3));
CREATE TABLE "CoachCommand" ("id" TEXT PRIMARY KEY,"actorId" TEXT NOT NULL,"scope" TEXT NOT NULL,"type" TEXT NOT NULL,"command" JSONB NOT NULL,"response" JSONB NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "CoachCommand_scope_createdAt_idx" ON "CoachCommand"("scope","createdAt");

CREATE UNIQUE INDEX "CoachApplication_tournamentId_coachId_key" ON "CoachApplication"("tournamentId","coachId");
CREATE TABLE "CoachSubmission" ("id" TEXT PRIMARY KEY,"applicationId" TEXT NOT NULL REFERENCES "CoachApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE,"revision" INTEGER NOT NULL,"rows" JSONB NOT NULL,"conditions" JSONB NOT NULL,"responsibility" JSONB NOT NULL,"identityBytes" BYTEA,"identityMime" TEXT,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "CoachSubmission_applicationId_revision_key" ON "CoachSubmission"("applicationId","revision");

CREATE TABLE "CoachPayment" ("id" TEXT PRIMARY KEY,"applicationId" TEXT REFERENCES "CoachApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE,"reference" TEXT NOT NULL,"amountTenge" INTEGER NOT NULL,"actorId" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "CoachPayment_reference_key" ON "CoachPayment"("reference");
