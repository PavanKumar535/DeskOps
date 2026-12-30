CREATE INDEX IF NOT EXISTS "UserInvitation_organisationId_revokedAt_createdAt_idx"
ON "UserInvitation"("organisationId", "revokedAt", "createdAt");
