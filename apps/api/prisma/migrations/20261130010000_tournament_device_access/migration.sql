-- Existing invitation/session expiry dates remain unchanged. NULL is explicitly
-- reserved for newly issued tournament-bound access.
ALTER TABLE "Invitation" ALTER COLUMN "expiresAt" DROP NOT NULL;
ALTER TABLE "Session" ALTER COLUMN "expiresAt" DROP NOT NULL;
ALTER TABLE "Session" ADD COLUMN "deviceTokenHash" TEXT;
ALTER TABLE "Session" ADD CONSTRAINT "Session_device_token_hash_check"
  CHECK ("deviceTokenHash" IS NULL OR "deviceTokenHash" ~ '^[a-f0-9]{64}$');
ALTER TABLE "Session" ADD CONSTRAINT "Session_tournament_access_check"
  CHECK ("expiresAt" IS NOT NULL OR ("invitationId" IS NOT NULL AND "tatamiId" IS NOT NULL AND "deviceTokenHash" IS NOT NULL));
