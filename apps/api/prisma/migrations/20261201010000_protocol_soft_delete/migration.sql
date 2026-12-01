ALTER TABLE "ProtocolArtifact" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "ProtocolArtifact" ADD CONSTRAINT "ProtocolArtifact_deleted_unpublished" CHECK ("deletedAt" IS NULL OR "publishedAt" IS NULL);
