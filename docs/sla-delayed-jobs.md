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
   - **Triage (`POST /api/v1/tickets/:id/triage`)**:
     - If `priority` changes (or `slaDeadline` is missing, or normalizing a legacy `REOPENED` ticket): recalculates `slaDeadline` from `slaStartedAt` (or `now` for legacy `REOPENED`), increments `slaVersion`, clears `slaWarningSentAt` / `slaEscalatedAt`, cancels previous-version jobs, and schedules new jobs.
     - If `priority` is unchanged on an already-scheduled ticket (e.g. `category`-only update): leaves `slaVersion` and existing delayed jobs untouched to avoid unnecessary rescheduling.
   - **Non-SLA status/assignment transitions (`assignTicket`, `ASSIGNED -> IN_PROGRESS`)**: Leave `slaVersion`, `slaDeadline`, and pending delayed jobs untouched.
   - **`IN_PROGRESS -> ON_HOLD` (Pause)**: Sets `slaPausedAt = now`, increments `slaVersion`, and cancels pending delayed jobs so no warning/escalation fires while paused.
   - **`ON_HOLD -> IN_PROGRESS` (Resume)**: Computes `pausedMs = now - slaPausedAt`, shifts `slaStartedAt` and `slaDeadline` forward by `pausedMs` to preserve exact remaining SLA time, clears `slaPausedAt`, increments `slaVersion`, cancels previous jobs (if any), and schedules remaining un-sent jobs (if `slaWarningSentAt` was already set prior to hold, only the 100% escalation job is scheduled).
   - **`RESOLVED` / `CLOSED` / `mergeTickets`**: Clears `slaPausedAt`, increments `slaVersion`, and cancels pending delayed jobs (`cancelOnly: true`).
   - **`reopenTicket` (`CLOSED -> TRIAGED`)**: Starts a fresh SLA cycle with `slaStartedAt = now`, new `slaDeadline`, cleared warning/escalation timestamps, and incremented `slaVersion`, cancelling obsolete jobs and scheduling new 75% and 100% jobs.
   - **Manual SLA deadline update (`PATCH /api/v1/tickets/:id/sla`)**: Restricted to `STAFF` (own store, FR-1.08) and `ORG_ADMIN`; validates `slaDeadline > slaStartedAt`, rejects `RESOLVED`/`CLOSED`/merged tickets, increments `slaVersion` with optimistic concurrency, records `TicketEvent` + `AuditLog`, cancels old jobs, and schedules updated jobs (or keeps cancelled if currently `ON_HOLD`).
4. **Notification Architecture**:
   - Reuses existing Socket.IO staff rooms (`emitTicketChanged(organisationId, ticketId, "sla_warning" | "sla_escalated", "staff")`) plus `TicketEvent` (`SLA_WARNING_75` / `SLA_ESCALATED_100`) and `AuditLog` persistence. No external email provider was invented.

---

## 4. Reliability, Concurrency & Idempotency

- **Deterministic Job IDs**: `sla-${type}_${organisationId}_${ticketId}_v${slaVersion}` (colon-free for BullMQ compatibility) prevents duplicate jobs for the same ticket and `slaVersion`.
- **Optimistic Concurrency Across All SLA Updates**: `triageTicket`, `updateTicketStatus`, `updateTicketSlaDeadline`, `resolveTicket`, `closeTicket`, `reopenTicket`, and `mergeTickets` guard mutations with `slaVersion` in conditional `updateMany` predicates inside `prisma.$transaction`, returning `409 Conflict` on concurrent races before any queue mutation runs.
- **Stale Job Invalidation**: Old jobs are removed best-effort on deadline/state changes; even if an old job executes concurrently, `evaluateTicketSlaEligibility` rejects any mismatch in `organisationId`, `slaVersion`, `slaDeadline`, `mergedIntoId`, `slaPausedAt`, or terminal `status`.
- **Atomic Execution**: `executeSlaJob` uses a conditional `updateMany` inside `prisma.$transaction` checking `id`, `organisationId`, `slaVersion`, `slaDeadline`, `mergedIntoId: null`, `slaPausedAt: null`, `status NOT IN (RESOLVED, CLOSED, ON_HOLD)`, and `slaWarningSentAt IS NULL` / `slaEscalatedAt IS NULL`.
- **Retries & Shutdown**: Jobs retry 3 times with exponential backoff (`2000ms` base); `server.ts` registers `SIGTERM`/`SIGINT` graceful shutdown for the SLA worker, queue, Socket.IO, HTTP server, and Prisma.

---

## 5. Verification & Test Commands

Run from `backend/`:

```bash
# Unit tests (mocked Prisma/Redis with fake timers for SLA scheduling, pause/resume, priority, reopen, merge, concurrency)
npx vitest run tests/slaJobs.test.ts

# Integration tests (requires PostgreSQL; runs live BullMQ delayed-job execution when REDIS_URL is reachable)
npx vitest run tests/slaIntegration.test.ts

# TypeScript build & Prisma schema validation
npx prisma validate
npm run build
```
