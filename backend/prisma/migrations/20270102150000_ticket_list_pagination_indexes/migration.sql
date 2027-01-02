-- Additive composite indexes for cursor-based ticket listing pagination (NFR-04 / NFR-05).
-- Safe for existing data; no tables or columns dropped or altered.

CREATE INDEX IF NOT EXISTS "Ticket_organisationId_createdAt_id_idx"
ON "Ticket" ("organisationId", "createdAt" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "Ticket_organisationId_propertyId_createdAt_id_idx"
ON "Ticket" ("organisationId", "propertyId", "createdAt" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "Ticket_organisationId_status_createdAt_id_idx"
ON "Ticket" ("organisationId", "status", "createdAt" DESC, "id" DESC);
