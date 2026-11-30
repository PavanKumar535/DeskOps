# DeskOps Final Presentation Rehearsal Guide (Engineer D)

**Presenter:** Engineer D  
**Role:** Platform, Reliability, and DevOps Engineer  
**Project:** DeskOps – Multi-Tenant Service Desk Platform with SLA Engine  
**Presentation Audience:** Mentors, Technical Assessors, and Engineering Peers  
**Estimated Speaking Duration:** 3–5 minutes  

---

## Section A: Personal Introduction & Role Overview

> "Hello everyone. My name is Engineer D, and I served as the Platform and DevOps Engineer for our team throughout the development of DeskOps.
>
> In our team structure, while my colleagues focused on UI implementation, core ticket domain logic, and notification subsystems, my responsibility was to ensure that the platform as a whole is rock-solid, secure, reproducible, and ready for production operations.
>
> My ownership spans containerized infrastructure, database tenant isolation, continuous integration and automated testing pipelines, release readiness, and performance monitoring."

---

## Section B: My Module & Platform Area

DeskOps is built as a modern multi-tenant cloud application. My technical domain covers five core pillars:

1. **Multi-Tenant Architecture & Data Isolation:**
   - Designed and verified strict row-level and application-level isolation between organisations (e.g. Acme Facilities Management vs Apex Properties).
   - Enforced database filtering using composite indexes (`id_organisationId`) and express tenant middleware to make cross-tenant data leakage impossible.

2. **Dockerization & Reproducible Environments:**
   - Orchestrated our local and CI service topologies using Docker Compose, containerizing PostgreSQL 15, Redis 7, the Express backend, and the React frontend.
   - Ensured consistent environment variable handling and automated database seeding for both development and automated test execution.

3. **CI/CD Automation & Quality Gates:**
   - Established GitHub Actions workflows executing TypeScript type checking, linting, unit testing, and full-stack integration suites on every pull request.
   - Maintained a strict zero-regression policy: code cannot reach `main` unless all automated tests and builds pass cleanly.

4. **Reliability & Background Worker Architecture:**
   - Configured background job processing using BullMQ and Redis for asynchronous workloads, specifically image thumbnail generation with Supabase Object Storage.
   - Designed retry policies, stall detection, and idempotency guarantees so that infrastructure hiccups never corrupt user data.

5. **Release Engineering & Documentation:**
   - Built the OpenAPI 3.0 specification served directly at `/docs` through an interactive Swagger UI.
   - Conducted real performance and Core Web Vitals audits using Google Lighthouse, achieving 99 Performance and 100 Best Practices on staging.

---

## Section C: Completed Technical Contribution (FR-1.08 Greenfield Client Rule)

### Requirement Summary
For our client **Coppergate Retail Services**, retail operations require strict physical store boundaries:
- Each ticket is associated with one specific physical retail store.
- **Store Managers (`STAFF`)** must only be able to view, list, and close tickets for their own assigned store.
- **Head Office users (`ORG_ADMIN`)** maintain organization-wide governance and can view and close tickets across all stores within their organization.

### Technical Implementation & End-to-End Flow
Here is the step-by-step technical mechanism I implemented:

```
[Incoming HTTP Request] 
         │
         ▼
[requireAuth & tenantMiddleware] ──► Validates JWT, extracts userId & organisationId
         │
         ▼
[Ticket Controller & Service]
         │
         ├─► 1. Identify User Role (ORG_ADMIN vs STAFF vs RESIDENT)
         │
         ├─► 2. Resolve Store Assignment:
         │      getUserStoreId(userId, organisationId) fetches StoreStaff record.
         │
         ├─► 3. If STAFF:
         │      - Ticket Listing: automatically injects `where: { propertyId: assignedStoreId }`
         │      - Single Ticket / Events / Close: invokes assertStoreAccess(ticket, user)
         │        -> If ticket.propertyId !== assignedStoreId => throws 403 Forbidden
         │
         └─► 4. If ORG_ADMIN:
                - Granted access across all stores within organisationId (tenant boundary preserved).
```

### Verification & Testing
I wrote automated test coverage in `backend/tests/ticketLifecycle.test.ts` verifying:
1. Store Manager successfully closes a ticket in their own store.
2. Store Manager receives `403 Forbidden` when attempting to close another store's ticket.
3. Store Manager receives `403 Forbidden` when attempting to retrieve another store's ticket details or event timeline.
4. Ticket listings strictly filter out tickets belonging to other stores.
5. Head Office can view and close tickets across all stores in the organization.
6. Head Office is prevented from accessing tickets belonging to other organizations.

---

## Section D: Client Requirement Context (Coppergate Retail Services)

In commercial retail facilities management, store managers are on-site operators accountable for their individual unit maintenance and operating budgets. 

If a store manager in Bristol could view or close maintenance tickets for an Oxford store:
- It creates privacy and operational conflicts between store managers.
- Store managers could accidentally close or triage tickets outside their physical jurisdiction.
- Billing, SLA accountability, and contractor dispatches would become chaotic.

By enforcing store access directly in the database query layer and service layer rather than relying on frontend UI filtering, we guarantee security even if API calls are manipulated directly.

---

## Section E: Worker-Stops-Mid-Job Scenario (DeskOps Architecture Analysis)

### Real Component Under Analysis
Our actual asynchronous background worker in DeskOps:
- **Queue:** `attachment-thumbnails` (`backend/src/queues/thumbnail.queue.ts`)
- **Worker:** `thumbnail.worker.ts` (`backend/src/workers/thumbnail.worker.ts`)
- **Storage:** Supabase Storage bucket `ticket-attachments`
- **Database:** Prisma `Attachment` model with statuses: `PENDING`, `PROCESSING`, `READY`, `FAILED`

### What Happens Step-by-Step When the Worker Dies Mid-Job
Consider a scenario where an attachment has been uploaded, and the worker begins processing the thumbnail when an abrupt server failure (OOM kill, node crash, power failure) occurs:

```
[1. Job Picked Up]
   - Worker fetches job from BullMQ queue.
   - Updates Prisma DB: Attachment status set to "PROCESSING".
   - Downloads original image buffer from Supabase.
         │
         ▼
[2. SUDDEN WORKER CRASH (e.g., SIGKILL / Node crash)]
   - Worker process terminates abruptly during Sharp resize.
   - Redis still holds the job key, but the active worker process is gone.
         │
         ▼
[3. BullMQ Lock Expiration & Stall Detection]
   - While processing, BullMQ holds a distributed lock in Redis (`lockDuration = 30000ms`).
   - The worker periodically renews this lock ("heartbeat").
   - Since the worker died, lock renewal ceases.
   - When the lock expires, BullMQ's stall checker (`stalledInterval`) detects the orphaned job.
         │
         ▼
[4. Automatic Recovery / Re-queueing]
   - BullMQ moves the job back to the `wait` queue for retry (up to `attempts: 3`).
   - When a healthy worker instance picks up the job:
     a) It re-downloads the original image.
     b) Sharp resizes to 400x400 WebP.
     c) Supabase upload uses `upsert: true` -> idempotent overwrite of thumbnail.
     d) DB is updated: Attachment status set to `READY`, `thumbnailPath` set.
         │
         ▼
[5. Poison-Pill / Repeated Failure Handling]
   - If the crash was caused by a corrupted image (poison pill) that always crashes Sharp:
   - Once `attemptsMade >= job.opts.attempts` (exhausted 3 retries):
   - BullMQ moves job to the `Failed` set.
   - Worker `on('failed')` handler executes: updates DB status to `FAILED`.
   - Result: Database remains fully consistent, queue does not stall, and administrators are alerted.
```

---

## Section F: 3 to 5 Minute Rehearsal Speaking Script

*(Read at a confident, natural pace – approximately 130 words per minute)*

> "Good morning mentors and team. I am Engineer D, responsible for DevOps, infrastructure, and platform reliability on DeskOps.
>
> My goal this month was to ensure DeskOps is not just a collection of features, but a production-grade platform. I established our containerized environments, configured our CI/CD pipelines in GitHub Actions, enforced strict multi-tenant data boundaries, and managed our release readiness for v1.0.0.
>
> In Week 3, I took ownership of our Greenfield client requirement, FR-1.08, for Coppergate Retail Services. Coppergate required that Store Managers only have access to tickets within their assigned physical store, while Head Office administrators retain full visibility across all stores. 
>
> To implement this securely, I didn't rely on frontend UI checks. I built the enforcement directly into the backend service layer. When an authenticated request arrives, our middleware extracts the verified user identity and organisation. For Store Managers, our service queries their assigned store from the `StoreStaff` database relation. All ticket queries automatically scope to that store ID, and any attempt to view, triage, or close a ticket from another store immediately returns a 403 Forbidden. I backed this with 10 automated test scenarios covering both happy paths and hostile access attempts.
>
> Looking at our background architecture, a critical reliability topic is: what happens when a worker stops mid-job? In DeskOps, our thumbnail worker handles image resizing via BullMQ and Redis. If a worker process terminates mid-execution—say due to an out-of-memory crash—our architecture handles it gracefully. BullMQ maintains distributed locks with a heartbeat. When a crashed worker fails to heartbeat, the lock expires, stall detection triggers, and the job is automatically returned to the queue. Because our Supabase storage uploads use idempotent upserts and our database status transitions are atomic, another worker picks up the job and completes it seamlessly without leaving orphaned states.
>
> For our v1.0.0 release submission, I have verified our TypeScript compilation, frontend Vite build, and automated test suites. We have integrated complete OpenAPI 3.0 documentation directly at `/docs` with interactive Swagger UI. Furthermore, our live staging Lighthouse audit achieved a 99 Performance score and 100 in Best Practices with a First Contentful Paint of just 1.2 seconds.
>
> DeskOps is fully tested, documented, and ready for release. Thank you, and I look forward to your questions."

---

## Section G: Likely Mentor Questions & Professional Technical Answers

### Q1: Why did you implement store access restrictions in the backend rather than just filtering the list in React?
**Answer:**  
Frontend filtering is purely cosmetic; anyone with browser DevTools can inspect API responses or send direct HTTP requests to other ticket IDs. Implementing `assertStoreAccess` in the backend service layer guarantees that data never leaves the database if the user does not possess authorization, maintaining strict zero-trust security.

### Q2: How do you prevent a Store Manager from spoofing another store ID when creating a ticket?
**Answer:**  
In our `createTicket` controller, if the user has the Store Manager role, the service ignores or validates any supplied property ID against their verified store assignment in the database. If there is a mismatch, the request is rejected immediately with a 403 Forbidden.

### Q3: How does DeskOps ensure tenant isolation between completely different organisations?
**Answer:**  
Every database entity includes an `organisationId` column. Our Express `tenantMiddleware` extracts the tenant ID from the verified JWT. All Prisma queries explicitly filter by `organisationId`, and critical lookups use Prisma composite unique constraints (`id_organisationId`). This prevents Org A from ever accessing Org B records even if an attacker guesses valid UUIDs.

### Q4: In your BullMQ worker, what prevents duplicate thumbnail uploads if a job is retried?
**Answer:**  
Idempotency. In `thumbnail.worker.ts`, the Supabase upload call uses `{ upsert: true }` and generates a deterministic file path based on the attachment ID (`thumbnails/{attachmentId}.webp`). If a retried job writes the file again, it safely overwrites the existing object without creating orphaned files or conflicting records.

### Q5: What is the difference between a stalled job and a failed job in BullMQ?
**Answer:**  
A stalled job occurs when the worker process unexpectedly stops communicating (e.g. crashes or hangs) while holding the lock. BullMQ detects this after the lock timeout and re-queues the job. A failed job occurs when the worker executes code that throws an unhandled error or reaches max retries, moving the job to the failed state and triggering failure hooks.

### Q6: Why did you choose optimistic locking for ticket assignment instead of pessimistic locking?
**Answer:**  
In service desks, simultaneous assignment collisions are relatively rare compared to reads. Optimistic locking using a `version` integer provides high read throughput without holding open database locks. If two dispatchers assign a ticket at the same millisecond, the first succeeds (`version = 1 -> 2`), and the second gets a 409 Conflict, prompting them to refresh their UI.

### Q7: Where is the OpenAPI documentation hosted, and how does it stay synchronized?
**Answer:**  
It is hosted directly by our Express backend at `GET /docs` for interactive Swagger UI, and `GET /openapi.json` for machine consumers. By embedding it into the backend repository, documentation is versioned alongside the code, tested in CI, and deployed simultaneously with the service.

### Q8: What does your Lighthouse audit tell us about the production readiness of the frontend?
**Answer:**  
Our staging audit scored 99 in Performance and 100 in Best Practices. Crucially, First Contentful Paint is 1.2s and Total Blocking Time is only 40ms. This confirms that Vite bundle minification and code splitting prevent main-thread lag, delivering an instant, responsive interface for field technicians and dispatchers.

### Q9: What happens if Redis is temporarily unreachable when a user uploads an attachment?
**Answer:**  
The file is already safely persisted in Supabase Storage with status `PENDING`. If Redis is temporarily unreachable, the enqueue operation will catch the connection error and log an alert. A scheduled reconciliation worker or manual replay can scan for `PENDING` attachments older than 5 minutes and re-enqueue them once Redis recovers.

### Q10: What steps are required before we can safely push the `v1.0.0` tag to production?
**Answer:**  
As documented in our `v1.0.0-release-checklist.md`: PR review and approval into `main`, green CI build check, running database migrations via `prisma migrate deploy`, verifying health checks on staging, and creating an annotated Git tag `v1.0.0`.
