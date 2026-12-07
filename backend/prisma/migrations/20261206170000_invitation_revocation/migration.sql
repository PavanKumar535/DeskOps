ALTER TABLE "UserInvitation" ADD COLUMN "revokedAt" TIMESTAMP(3);
CREATE INDEX "UserInvitation_organisationId_revokedAt_createdAt_idx" ON "UserInvitation"("organisationId", "revokedAt", "createdAt");
