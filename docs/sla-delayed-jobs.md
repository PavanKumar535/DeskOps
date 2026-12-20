# DeskOps – Delayed BullMQ SLA Warning & Escalation Jobs

**Author:** Engineer D (Platform / Delivery)  
**Date:** 20 December 2026  
**Scope:** Phase 2 SLA Foundations (75% Warning & 100% Escalation Delayed Jobs)

---

## 1. Overview

DeskOps uses Redis and BullMQ (`ticket-sla` queue) to schedule two delayed jobs whenever a ticket enters an active SLA window:

1. **75% SLA Warning (`sla-warning`)** — scheduled at `slaStartedAt + floor(0.75 * (slaDeadline - slaStartedAt))`.
2. **100% SLA Escalation (`sla-escalation`)** — scheduled at `slaDeadline`.

Both jobs re-fetch the latest ticket state from PostgreSQL (scoped by `(ticketId, organisationId)`) before taking any action.

---

## 2. Database Schema Changes

Additive Prisma migration `20261220120000_ticket_sla_tracking` adds the following columns to `"Ticket"` along with index `"Ticket_organisationId_status_slaDeadline_idx"`:

- `slaStartedAt` (`TIMESTAMP(3)`, nullable): Start of the active SLA window.
- `slaDeadline` (`TIMESTAMP(3)`, nullable): Target SLA deadline.
- `slaPausedAt` (`TIMESTAMP(3)`, nullable): Timestamp when a ticket entered `ON_HOLD`.
- `slaWarningSentAt` (`TIMESTAMP(3)`, nullable): Timestamp when the 75% warning fired.
- `slaEscalatedAt` (`TIMESTAMP(3)`, nullable): Timestamp when the 100% escalation fired.
- `slaVersion` (`INTEGER NOT NULL DEFAULT 0`): Monotonically incremented whenever the SLA deadline or active window changes, invalidating older delayed jobs.

---

## 3. Documented Business Rules & Safe Assumptions

Because Phase 2 SLA policy tables were not yet present in the repository, the following safe, configurable defaults are used and documented:

1. **Default Priority SLA Windows** (configurable via `SLA_URGENT_MINUTES`, `SLA_HIGH_MINUTES`, `SLA_MEDIUM_MINUTES`, `SLA_LOW_MINUTES`):
   - `URGENT`: 240 minutes (4 hours)
   - `HIGH`: 480 minutes (8 hours)
   - `MEDIUM`: 1440 minutes (24 hours)
   - `LOW`: 4320 minutes (72 hours)
2. **Ineligible States**:
   - Tickets in `RESOLVED`, `CLOSED`, `ON_HOLD`, or merged duplicates (`mergedIntoId != null`) are ineligible for SLA warnings and escalations.
   - No `CANCELLED` enum value was added to `TicketStatus` because Phase 1's state machine does not define one.
3. **Lifecycle Behavior**:
   - **Create (`POST /api/v1/tickets` & inbound email new ticket)**: Sets `slaStartedAt`, `slaDeadline`, and `slaVersion = 1`, and schedules both delayed jobs.
   - **Triage priority change**: Recalculates `slaDeadline` from `slaStartedAt ?? createdAt`, increments `slaVersion`, resets warning/escalation flags, cancels previous version jobs, and schedules new jobs.
   - **`IN_PROGRESS -> ON_HOLD` (Pause)**: Sets `slaPausedAt`, increments `slaVersion`, and cancels pending delayed jobs.
   - **`ON_HOLD -> IN_PROGRESS` (Resume)**: Shifts `slaStartedAt` and `slaDeadline` forward by the elapsed hold duration, clears `slaPausedAt`, increments `slaVersion`, and reschedules remaining jobs.
   - **`RESOLVED` / `CLOSED` / `mergeTickets`**: Clears `slaPausedAt`, increments `slaVersion`, and cancels pending delayed jobs.
   - **`reopenTicket` (`CLOSED -> TRIAGED`)**: Starts a fresh SLA cycle with a new `slaStartedAt`, `slaDeadline`, cleared warning/escalation timestamps, and incremented `slaVersion`.
   - **Manual SLA deadline update (`PATCH /api/v1/tickets/:id/sla`)**: Restricted to `STAFF` (own store, FR-1.08) and `ORG_ADMIN`; validates deadline > `slaStartedAt`, increments `slaVersion` with optimistic concurrency, records `TicketEvent` + `AuditLog`, cancels old jobs, and schedules updated jobs.
4. **Notification Architecture**:
   - Reuses existing Socket.IO staff rooms (`emitTicketChanged(organisationId, ticketId, "sla_warning" | "sla_escalated", "staff")`) plus `TicketEvent` (`SLA_WARNING_75` / `SLA_ESCALATED_100`) and `AuditLog` persistence. No external email provider was invented.

---

## 4. Reliability & Idempotency

- **Deterministic Job IDs**: `sla-${type}_${organisationId}_${ticketId}_v${slaVersion}` (colon-free for BullMQ compatibility) prevents duplicate jobs for the same ticket and `slaVersion`.
- **Stale Job Invalidation**: Old jobs are removed best-effort on deadline/state changes; even if an old job executes concurrently, `evaluateTicketSlaEligibility` rejects any mismatch in `slaVersion` or `slaDeadline`.
- **Atomic Execution**: `executeSlaJob` uses a conditional `updateMany` inside `prisma.$transaction` checking `id`, `organisationId`, `slaVersion`, `slaDeadline`, `mergedIntoId: null`, `slaPausedAt: null`, `status NOT IN (RESOLVED, CLOSED, ON_HOLD)`, and `slaWarningSentAt IS NULL` / `slaEscalatedAt IS NULL`.
- **Retries & Shutdown**: Jobs retry 3 times with exponential backoff (`2000ms` base); `server.ts` registers `SIGTERM`/`SIGINT` graceful shutdown for the SLA worker, queue, Socket.IO, HTTP server, and Prisma.
