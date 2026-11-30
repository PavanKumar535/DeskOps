# DeskOps – Worker-Stop Mid-Job Rehearsal Guide & Test Script

This document details the exact technical procedure to rehearse the **Worker-Stops-Mid-Job** scenario safely without impacting live production services.

---

## 1. Safety Rules & Environment Requirements

> **SAFETY NOTICE:**
> - **NEVER** stop or kill workers in a production environment or against production databases.
> - Perform this rehearsal **ONLY** in a local development environment or an isolated staging instance using dedicated test attachments.

### Prerequisites:
- Redis instance running locally (`localhost:6379`) or via Docker (`docker compose up -d redis`).
- PostgreSQL running locally or via Docker (`docker compose up -d postgres`).
- Environment variables configured in `backend/.env`.

---

## 2. Technical Architecture & Worker Implementation Under Test

- **Queue:** `attachment-thumbnails` (`backend/src/queues/thumbnail.queue.ts`)
- **Worker Process:** `thumbnail.worker.ts` (`backend/src/workers/thumbnail.worker.ts`)
- **Concurrency:** 3 concurrent jobs
- **Storage:** Supabase Storage (`ticket-attachments` bucket)
- **Database Model:** `Attachment` (Statuses: `PENDING`, `PROCESSING`, `READY`, `FAILED`)

### Key Recovery Mechanics:
1. **BullMQ Lock Lease (`lockDuration`):** While processing, the worker holds a distributed lock in Redis with a 30-second lease, renewed via regular heartbeats.
2. **Stall Detection (`stalledInterval`):** When the worker process is killed (`SIGKILL` / `SIGTERM`), lock renewals stop. When the lease expires, BullMQ's stall checker flags the job as stalled.
3. **Re-queueing (`maxStalledCount: 1`):** BullMQ moves the stalled job from the active state back to `wait`.
4. **Idempotent Overwrite:** The worker uploads to Supabase with `{ upsert: true }` using deterministic keys (`${organisationId}/${ticketId}/thumbnails/${attachmentId}.webp`). Reprocessing never creates duplicate files.
5. **Dead-Letter / Failure Transition:** If a poison-pill job continuously crashes the worker, after `job.opts.attempts` is reached, the worker's `on('failed')` hook transitions the attachment status in Prisma to `FAILED`.

---

## 3. Step-by-Step Rehearsal Script

### Step 1: Start Redis and PostgreSQL (Local Docker)
```powershell
docker compose up -d postgres redis
```

### Step 2: Start the Standalone Worker Process
In Terminal 1:
```powershell
Set-Location backend
npx tsx src/workers/thumbnail.worker.ts
```
*Expected Output:*
```text
Thumbnail queue initialized
Thumbnail worker initialized
```

### Step 3: Enqueue a Test Thumbnail Job
In Terminal 2, run a test dispatch script:
```powershell
Set-Location backend
node -e "
const { thumbnailQueue } = require('./dist/queues/thumbnail.queue.js');
(async () => {
  const job = await thumbnailQueue.add('generate-thumbnail', {
    attachmentId: 'test-attachment-uuid-123'
  }, { attempts: 3, backoff: { type: 'exponential', delay: 1000 } });
  console.log('Job enqueued with ID:', job.id);
  process.exit(0);
})();
"
```

### Step 4: Stop the Worker Mid-Execution
1. Observe Terminal 1 logging: `Processing job <job-id>...` (status set to `PROCESSING` in DB).
2. Immediately press `Ctrl + C` in Terminal 1 or terminate the process:
   ```powershell
   # In PowerShell to simulate abrupt crash:
   Stop-Process -Name "node" -Force
   ```
3. In Terminal 2, inspect the BullMQ queue state:
   ```powershell
   node -e "
   const { thumbnailQueue } = require('./dist/queues/thumbnail.queue.js');
   (async () => {
     const counts = await thumbnailQueue.getJobCounts();
     console.log('Current Queue Counts:', counts);
     process.exit(0);
   })();
   "
   ```
   *Observation:* Job is still registered in Redis; lock timer is ticking down.

### Step 5: Restart the Worker
In Terminal 1, restart the worker:
```powershell
Set-Location backend
npx tsx src/workers/thumbnail.worker.ts
```

### Step 6: Verify Recovery & Completion
*Observation:*
1. BullMQ detects the expired lock from the previous process and logs a stalled recovery.
2. The newly started worker picks up the job from the `wait` queue.
3. The image is downloaded from Supabase, resized by `sharp`, and uploaded with `upsert: true`.
4. Attachment status in Prisma updates to `READY`.
5. Terminal 1 logs: `Thumbnail processed: <attachmentId>`.

---

## 4. Rehearsal Environment Blockers & Fallback Explanation

If Docker Desktop is offline during the rehearsal:
- **Blocker:** Local Redis container cannot bind port 6379.
- **Fallback Verbal Explanation for Presentation:**  
  Walk the mentor through the exact architecture in `thumbnail.worker.ts` lines 85–106 and `thumbnail.queue.ts`:
  1. Show how BullMQ's distributed lock lease prevents multiple workers from processing the same file at once.
  2. Explain that abrupt worker termination breaks heartbeat renewal, allowing stall detection to automatically re-enqueue the job.
  3. Point out line 67 in `thumbnail.worker.ts`: `upsert: true` ensures that restarting and reprocessing is 100% idempotent and safe.
