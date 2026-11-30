# DeskOps – Individual Speaking Scripts (Under 5 Minutes)

These scripts provide conversational, natural explanations based directly on the actual DeskOps codebase. Neither member needs to read slides; focus on explaining *what was built*, *why it is needed*, *how it works*, and *where in the code it lives*.

---

## 1. Speaking Script: Pavan (Engineer D – Platform, Reliability & DevOps)

**Estimated speaking time:** 3 minutes 45 seconds  
**Key Code Files to Reference:**
- `backend/src/app.ts` & `backend/src/docs/docs.routes.ts` (API Documentation & Scoped CSP)
- `.github/workflows/ci.yml` (CI/CD Pipelines & Test Gates)
- `backend/src/queues/thumbnail.queue.ts` & `backend/src/workers/thumbnail.worker.ts` (Background Worker & Redis)
- `render.yaml` (Staging infrastructure)

### Verbal Delivery:
> "Good morning mentors and team. I am Pavan, Engineer D on the DeskOps platform. My primary ownership throughout this project has been infrastructure reliability, CI/CD automation, DevOps, and release engineering.
>
> **What I Implemented:**  
> When developing a multi-tenant cloud application, features are only as dependable as the pipeline that ships them. I established our complete containerized environment using Docker Compose, bringing up PostgreSQL 15, Redis 7, the Express backend, and the Vite React frontend. In our repository, I built our GitHub Actions CI pipeline, which executes TypeScript compilation, Prisma schema generation, full backend unit and integration suites, and Playwright end-to-end tests sequentially.
>
> For our v1.0.0 release submission, I integrated full OpenAPI 3.0 documentation served directly at `/docs` with Swagger UI. Crucially, I engineered a route-scoped Content Security Policy using Helmet so that loading Swagger UI assets doesn't compromise the strict security headers on our core API endpoints. I also executed our production-readiness audit on our staging deployment, where our frontend scored 99 in Performance and 100 in Best Practices on Google Lighthouse.
>
> **The Client Rule (Coppergate Retail Services):**  
> On the platform side, our client requirement (FR-1.08) mandates that Store Managers only access tickets for their own physical store, while Head Office has multi-store visibility. My responsibility was ensuring this boundary is impenetrable at the network and tenant layer. I verified that even if someone manipulates HTTP parameters or tries cross-tenant ID enumeration, our backend returns a secure `404 Not Found` rather than leaking store existence or data.
>
> **Worker-Stop Mid-Job Scenario:**  
> In DeskOps, our background worker resizes uploaded ticket attachments using BullMQ and Redis. What happens if a worker terminates mid-job—say due to an out-of-memory crash?  
> BullMQ handles this with distributed lock leases. While a worker is actively processing an image, it maintains a lock heartbeat in Redis. If the worker abruptly crashes, the lock heartbeat ceases. When the lock expires, BullMQ's stall detector identifies the orphaned job and safely moves it back to the `wait` queue. Because our Supabase storage upload uses `upsert: true`, another worker reprocesses the image and overwrites the destination path cleanly—zero duplicate files, zero data corruption.
>
> **Likely Mentor Question & Answer:**  
> *Mentor:* 'Why did you choose to run backend tests sequentially in CI instead of parallelizing them across threads?'  
> *Answer:* 'Our test suites execute live database operations against PostgreSQL, testing transaction rollbacks, tenant seeding, and optimistic locking concurrency. Running suites in parallel on the same test database caused interleaved seed conflicts. Running them sequentially with `--no-file-parallelism` ensures 100% deterministic test isolation and eliminates flaky CI runs.'"

---

## 2. Speaking Script: Paavan (Engineer B – Core Ticketing & Business Rules)

**Estimated speaking time:** 4 minutes  
**Key Code Files to Reference:**
- `backend/src/services/ticket.service.ts` (Ticket state machine, store access checks, optimistic locking)
- `backend/src/controllers/ticket.controller.ts` (HTTP handlers for lifecycle actions & merge)
- `backend/prisma/schema.prisma` (Database schema & relations)
- `backend/tests/ticketLifecycle.test.ts` (Automated authorization & lifecycle tests)

### Verbal Delivery:
> "Hello everyone. I am Paavan, Engineer B on DeskOps. My focus has been the core ticketing engine, relational data models, status transition rules, and the Greenfield client-specific access logic.
>
> **What I Implemented:**  
> A service desk platform lives and dies by its state transitions. I implemented the complete ticket lifecycle state machine: from `NEW` to `TRIAGED`, `ASSIGNED`, `IN_PROGRESS`, `ON_HOLD`, `RESOLVED`, `CLOSED`, and `REOPENED`. This isn't just arbitrary status strings; every transition is validated against strict state machine rules in `ticket.service.ts`. If someone tries to skip from `NEW` directly to `CLOSED`, the system rejects it. If a resident tries to reopen a ticket after the configured reopening window has passed, the request is rejected with a clear business error.
>
> For ticket assignment, I implemented optimistic concurrency protection. In commercial property management, multiple dispatchers might attempt to assign a critical ticket simultaneously. Rather than heavy database table locks, each ticket record has a `version` integer. When assigning a technician, the database update checks `WHERE id = ticketId AND version = expectedVersion`. If two requests collide, the first succeeds and increments the version to 2, while the second receives a `409 Conflict`, preserving data integrity.
>
> **The Client Rule (FR-1.08 Coppergate Retail Services):**  
> For Coppergate Retail Services, retail maintenance must follow physical store boundaries. Each ticket belongs to a specific store (`propertyId`). Store Managers (`STAFF`) must only see and close tickets belonging to their assigned store. Head Office (`ORG_ADMIN`) has organisation-wide visibility across all stores.  
> 
> I implemented this directly in the backend service layer. In `ticket.service.ts`, we never trust store IDs supplied in request bodies. Instead, `getUserStoreId()` queries the user's verified database record. For Store Managers, `getTickets()` automatically scopes the query to their store. If a Store Manager attempts to fetch another store's ticket or event history, `assertStoreAccess()` returns a `404 Not Found`. If they attempt to close another store's ticket, it returns `403 Forbidden`.
>
> **Worker-Stop Mid-Job Scenario:**  
> From a domain perspective, the worker processes `Attachment` entities. When a file is uploaded, its initial status is `PENDING`. As soon as the worker picks it up, it updates the database status to `PROCESSING`. If the worker dies mid-job, the database remains consistent because the attachment record retains its storage key and ticket relation. Once BullMQ re-queues the job and a healthy worker completes the thumbnail generation, the status transitions to `READY` and the `thumbnailKey` is saved. If the image is permanently corrupted, BullMQ exhausts its 3 retries and triggers the `on('failed')` hook, updating the attachment status to `FAILED` so users see an error state rather than an infinite loading spinner.
>
> **Likely Mentor Question & Answer:**  
> *Mentor:* 'Why return 404 instead of 403 when a Store Manager attempts to view another store's ticket by ID?'  
> *Answer:* 'Returning 403 Forbidden confirms that the ticket ID exists, allowing hostile users to enumerate ticket IDs and gather intelligence about store activity. Returning 404 Not Found treats tickets outside a manager's authorized store as non-existent, preventing enumeration attacks and protecting cross-store privacy.'"
