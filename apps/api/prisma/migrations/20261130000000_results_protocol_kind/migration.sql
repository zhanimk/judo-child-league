-- Preserve existing artifacts and their integrity checks while allowing combined results.
ALTER TABLE "ProtocolArtifact" DROP CONSTRAINT "ProtocolArtifact_content_check";
ALTER TABLE "ProtocolArtifact" ADD CONSTRAINT "ProtocolArtifact_content_check" CHECK (
  "kind" IN ('DRAW', 'PARTICIPANTS', 'RESULTS', 'TEAMS')
  AND "lang" IN ('ru', 'kk')
  AND "scope" IN ('ALL', 'SELECTED')
  AND "version" > 0
  AND "byteSize" > 0
  AND "byteSize" <= 67108864
  AND "byteSize" = octet_length("bytes")
  AND "sha256" ~ '^[a-f0-9]{64}$'
);
