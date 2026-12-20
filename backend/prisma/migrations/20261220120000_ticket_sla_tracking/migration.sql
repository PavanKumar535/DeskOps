ALTER TABLE "Ticket"
ADD COLUMN "slaStartedAt" TIMESTAMP(3),
ADD COLUMN "slaDeadline" TIMESTAMP(3),
ADD COLUMN "slaPausedAt" TIMESTAMP(3),
ADD COLUMN "slaWarningSentAt" TIMESTAMP(3),
ADD COLUMN "slaEscalatedAt" TIMESTAMP(3),
ADD COLUMN "slaVersion" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "Ticket_organisationId_status_slaDeadline_idx"
ON "Ticket"("organisationId", "status", "slaDeadline");
