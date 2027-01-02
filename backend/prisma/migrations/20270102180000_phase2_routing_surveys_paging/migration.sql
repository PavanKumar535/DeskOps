-- Additive Phase 2 schema migration: FR-2.04 RoutingRule, FR-2.07 SatisfactionSurvey, CR-2 OnCallPage
-- Safe for all existing data; zero destructive statements.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isOnCall" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "RoutingRule" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 1,
    "conditions" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "stopProcessing" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoutingRule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "SatisfactionSurvey" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "recipientId" TEXT,
    "tokenHash" TEXT NOT NULL,
    "rating" INTEGER,
    "comment" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SatisfactionSurvey_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "OnCallPage" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "technicianId" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'ON_CALL_PAGER',
    "status" TEXT NOT NULL DEFAULT 'PAGED',
    "idempotencyKey" TEXT NOT NULL,
    "windowTimezone" TEXT NOT NULL DEFAULT 'UTC',
    "triggeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB,

    CONSTRAINT "OnCallPage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "RoutingRule_id_organisationId_key" ON "RoutingRule"("id", "organisationId");
CREATE INDEX IF NOT EXISTS "RoutingRule_organisationId_enabled_priority_idx" ON "RoutingRule"("organisationId", "enabled", "priority");

CREATE UNIQUE INDEX IF NOT EXISTS "SatisfactionSurvey_tokenHash_key" ON "SatisfactionSurvey"("tokenHash");
CREATE UNIQUE INDEX IF NOT EXISTS "SatisfactionSurvey_id_organisationId_key" ON "SatisfactionSurvey"("id", "organisationId");
CREATE UNIQUE INDEX IF NOT EXISTS "SatisfactionSurvey_ticketId_organisationId_key" ON "SatisfactionSurvey"("ticketId", "organisationId");
CREATE INDEX IF NOT EXISTS "SatisfactionSurvey_organisationId_submittedAt_idx" ON "SatisfactionSurvey"("organisationId", "submittedAt");

CREATE UNIQUE INDEX IF NOT EXISTS "OnCallPage_idempotencyKey_key" ON "OnCallPage"("idempotencyKey");
CREATE UNIQUE INDEX IF NOT EXISTS "OnCallPage_id_organisationId_key" ON "OnCallPage"("id", "organisationId");
CREATE INDEX IF NOT EXISTS "OnCallPage_organisationId_ticketId_idx" ON "OnCallPage"("organisationId", "ticketId");

ALTER TABLE "RoutingRule" ADD CONSTRAINT "RoutingRule_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SatisfactionSurvey" ADD CONSTRAINT "SatisfactionSurvey_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SatisfactionSurvey" ADD CONSTRAINT "SatisfactionSurvey_ticketId_organisationId_fkey" FOREIGN KEY ("ticketId", "organisationId") REFERENCES "Ticket"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SatisfactionSurvey" ADD CONSTRAINT "SatisfactionSurvey_recipientId_organisationId_fkey" FOREIGN KEY ("recipientId", "organisationId") REFERENCES "User"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "OnCallPage" ADD CONSTRAINT "OnCallPage_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnCallPage" ADD CONSTRAINT "OnCallPage_ticketId_organisationId_fkey" FOREIGN KEY ("ticketId", "organisationId") REFERENCES "Ticket"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnCallPage" ADD CONSTRAINT "OnCallPage_technicianId_organisationId_fkey" FOREIGN KEY ("technicianId", "organisationId") REFERENCES "User"("id", "organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;
