CREATE TABLE "UserInvitation" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "unitId" TEXT,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserInvitation_tokenHash_key" ON "UserInvitation"("tokenHash");
CREATE INDEX "UserInvitation_organisationId_email_expiresAt_idx" ON "UserInvitation"("organisationId", "email", "expiresAt");
CREATE UNIQUE INDEX "User_email_organisationId_lower_key" ON "User" (lower("email"), "organisationId");

ALTER TABLE "UserInvitation" ADD CONSTRAINT "UserInvitation_organisationId_fkey"
  FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UserInvitation" ADD CONSTRAINT "UserInvitation_createdById_organisationId_fkey"
  FOREIGN KEY ("createdById", "organisationId") REFERENCES "User"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UserInvitation" ADD CONSTRAINT "UserInvitation_unitId_organisationId_fkey"
  FOREIGN KEY ("unitId", "organisationId") REFERENCES "Unit"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;
