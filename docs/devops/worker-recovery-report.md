# DeskOps v2.0.0 – BullMQ Worker Interruption & Recovery Report

**Date:** 2 January 2027  
**Branch:** `main` (`f2f4f6e`) / `chore/devops-v2-release-readiness`  
**Status:** **PARTIALLY COMPLETED (Live Redis SIGKILL Run Blocked Locally; Unit Recovery Guarantees Verified & Automated Script Ready)**  

---

## 1. Architecture Reviewed

| Component | File | Details |
|---|---|---|
| **Queue** | `backend/src/queues/sla.queue.ts` | Queue `ticket-sla`, `attempts: 3`, exponential backoff (`delay: 2000ms`), `removeOnComplete: 200`, `removeOnFail: 200`, deterministic colon-free job ID `sla-${type}_${organisationId}_${ticketId}_v${slaVersion}` |
| **Worker** | `backend/src/workers/sla.worker.ts` | `Worker` on `ticket-sla`, `concurrency: 5`, BullMQ default `lockDuration` (30s) & `stalledInterval` (30s), structured JSON logs on error & permanent failure, graceful `SIGINT`/`SIGTERM` shutdown |
| **Execution & Guards** | `backend/src/services/sla.service.ts` | `evaluateTicketSlaEligibility()` + atomic `prisma.$transaction` with conditional `updateMany` |
| **Health Probe** | `backend/src/routes/health.routes.ts` | `GET /health/worker` reports `workerModeEnabled`, `redis.connected`, and `slaWorker.{started, running}` |
| **Standalone Thumbnail Worker** | `backend/src/workers/thumbnail.worker.ts` | Queue `attachment-thumbnails`, `concurrency: 3`, idempotent `upsert: true` upload |

---

## 2. Live Execution Blocker (Honest Status)

A live `SIGKILL` mid-job test against Redis/BullMQ and PostgreSQL could **not** be executed directly in this session because:

1. **Local Environment:** `Docker Desktop Service` (`com.docker.service`) is **Stopped** and neither native `redis-server` nor `postgresql` is installed on this workstation.
2. **Staging Environment:** Live probe of `https://deskops-backend-staging.onrender.com/health/worker` on 2 January 2027 returned:
   ```json
   {
     "status": "success",
     "message": "API running without Redis worker mode",
     "data": {
       "workerModeEnabled": false,
       "redis": { "configured": false, "connected": false, "message": "REDIS_URL is not configured" },
       "slaWorker": { "started": false, "running": false }
     }
   }
   ```
   Therefore, **staging currently does NOT have Redis or the BullMQ SLA worker running**.

Per safety rules, no live results were fabricated.

---

## 3. Verification Completed in This Session

### 3.1 Unit-Level Eligibility, Idempotency & Concurrency Tests (`slaJobs.test.ts`)

Command (from `backend/`):
```powershell
npx vitest run tests/slaJobs.test.ts
```
Result: **25 / 25 tests PASSED** (`Exit Code 0`). Verified guarantees:
- Deterministic job IDs prevent duplicate scheduled jobs for the same `(type, organisationId, ticketId, slaVersion)`.
- `executeSlaJob()` re-fetches the ticket by composite tenant key `id_organisationId` before acting.
- Rejects cross-tenant mismatch (`tenant_mismatch`).
- Rejects merged duplicate tickets (`ticket_merged`).
- Rejects `RESOLVED` and `CLOSED` tickets (`ticket_terminal_status`).
- Rejects `ON_HOLD` / paused tickets (`ticket_on_hold`).
- Rejects stale `slaVersion` or mismatched `slaDeadline` (`stale_sla_version`, `stale_sla_deadline`).
- Atomic `updateMany` inside `prisma.$transaction` requires `slaEscalatedAt: null` (or `slaWarningSentAt: null`), preventing duplicate escalations even if BullMQ re-delivers a stalled job after a crash.

### 3.2 Controlled Live Recovery Script Created

A ready-to-run live verification script was created at:
- [`backend/scripts/verify-worker-recovery.mjs`](../../backend/scripts/verify-worker-recovery.mjs)

Safety guard: refuses to execute when `NODE_ENV=production`.

What it tests against real PostgreSQL + Redis + BullMQ:
1. Creates an active ticket (`IN_PROGRESS`) and a terminal ticket (`RESOLVED`).
2. Schedules real delayed SLA jobs via `scheduleTicketSlaJobs()`.
3. Injects a stale job targeting the `RESOLVED` ticket and a spoofed cross-tenant job (`organisationId: orgB.id`).
4. Spawns `dist/workers/sla.worker.js` as a separate child process (worker `#1`).
5. Sends `SIGKILL` to worker `#1` mid-processing window and records queue counts.
6. Spawns worker `#2` and waits up to 45s for BullMQ stall recovery / delayed execution.
7. Asserts:
   - `activeTicketEscalated === true`
   - `escalationEventCount === 1` (`noDuplicateEscalations === true`)
   - `resolvedTicketUnescalated === true`
   - `tenantIsolationPreserved === true`
8. Cleans up synthetic test records automatically.

### 3.3 Exact Commands to Complete Live Verification

Once Docker Desktop is running locally:

```powershell
# 1. Start PostgreSQL and Redis
docker compose up -d postgres redis

# 2. Prepare database and build
Set-Location backend
npm run db:generate
npx prisma migrate deploy
npm run seed
npm run build

# 3. Execute live SIGKILL interruption & recovery check
$env:DATABASE_URL="postgresql://deskops_user:deskops_dev_password@localhost:5433/deskops_db?schema=public"
$env:REDIS_URL="redis://localhost:6379"
$env:JWT_SECRET="local-recovery-test-secret"
node scripts/verify-worker-recovery.mjs
```

Record the printed `VERIFICATION RESULTS` JSON and queue counts here after execution.

---

## 4. Operational Reliability Findings

| Severity | Finding | Recommendation |
|---|---|---|
| **HIGH** | Staging backend has `REDIS_URL` unset (`workerModeEnabled: false`); SLA delayed jobs do not execute on staging. | Provision/attach Render Key Value (`deskops-redis-staging`) and verify `GET /health/worker` returns `workerModeEnabled: true` and `redis.connected: true`. |
| **MEDIUM** | No dead-letter queue (DLQ) admin inspection or replay endpoint exists (required by NFR-06). Failed jobs stay in BullMQ's failed set capped at `removeOnFail: 200`. | Add an `ORG_ADMIN`-scoped DLQ view/replay endpoint or document manual Redis/BullMQ inspection runbook step. |
| **LOW** | `sla.worker.ts` does not attach a `stalled` event listener (`slaWorkerInstance.on("stalled", ...)`) for observability during crash recovery. | Add structured JSON log on `stalled` events in a follow-up PR. |
