# DeskOps – Team Rehearsal Outline (All Members)

**Project:** DeskOps – Multi-Tenant Service Desk Platform with SLA Engine  
**Presentation Format:** Live rehearsal / Live demo (Under 5 minutes per member)  
**Team Structure:** 
- **Pavan (Engineer D & Shared Platform / Eng C)** – Platform, DevOps, Reliability & Infrastructure
- **Paavan (Engineer B & Shared Core / Eng A)** – Core Ticket Lifecycle, Business Rules & Data Architecture

---

## 1. Member Outline: Pavan (Engineer D – Platform, Reliability & DevOps)

### 1. My Module
- **Platform Reliability & Service Infrastructure:**
  - Automated CI/CD pipelines in GitHub Actions ensuring zero-regression code merges.
  - Multi-service container orchestration with Docker Compose (PostgreSQL 15, Redis 7, Express API, Vite React frontend).
  - Production & staging release engineering, environment hygiene, and OpenAPI 3.0 documentation served at `/docs`.

### 2. My Platform Area
- **DevOps, Continuous Integration, and Observability:**
  - Strict quality gates: TypeScript build verification, unit/integration suites, and Playwright end-to-end testing running sequentially in CI.
  - Interactive Swagger UI and machine-readable specification at `/openapi.json` with route-scoped Helmet Content Security Policies.
  - Staging deployment health monitoring on Render and automated Google Lighthouse audits (scoring 99 Performance, 100 Best Practices).

### 3. The Client Rule (Coppergate Retail Services – FR-1.08)
- **Tenant Isolation & Infrastructure Guardrails:**
  - Enforced organization-level isolation through Prisma composite keys and JWT tenant middleware.
  - Validated that Store Managers cannot bypass store filtering via HTTP headers, query tampering, or body injection.
  - Backed with automated cross-tenant security test suites verifying `404 Not Found` responses to prevent tenant enumeration.

### 4. The Worker-Stop Scenario
- **Worker Process Recovery & Resilient Infrastructure:**
  - Designed background job processing for image thumbnails using BullMQ and Redis.
  - Configured distributed locking (`lockDuration`) and heartbeat renewal.
  - When a worker dies mid-job, lock expiration triggers BullMQ stall detection to re-queue the task cleanly, while Supabase `upsert: true` ensures safe, idempotent reprocessing.

---

## 2. Member Outline: Paavan (Engineer B – Core Ticketing & Business Rules)

### 1. My Module
- **Ticket Lifecycle & Event History:**
  - Full state machine transition logic: `NEW -> TRIAGED -> ASSIGNED -> IN_PROGRESS -> ON_HOLD -> RESOLVED -> CLOSED -> REOPENED`.
  - Reopening window validation rejecting expired reopening requests.
  - Chronological ticket event history tracking every transition actor, timestamp, and audit payload.
  - Optimistic concurrency protection using version numbers to prevent race conditions during ticket assignment.

### 2. My Platform Area
- **Relational Domain Modeling & API Architecture:**
  - Prisma schema design covering Organisations, Properties, Units, Users, Tickets, Comments, Watchers, and Events.
  - RESTful API controllers and service layer handling state validations, comments (internal vs public), and duplicate ticket merge (CR-1).
  - Optimistic locking implementation: single-query conditional version matching returning `409 Conflict` on concurrent collisions.

### 3. The Client Rule (Coppergate Retail Services – FR-1.08)
- **Store-Level Access Restriction Implementation:**
  - Each retail ticket is mapped to a physical store (`propertyId`).
  - Store Managers (`STAFF`) can only view, list, and close tickets belonging to their assigned store.
  - Head Office administrators (`ORG_ADMIN`) retain organization-wide visibility across all stores.
  - Server-side store derivation via `getUserStoreId()` and strict enforcement via `assertStoreAccess()`, returning `403 Forbidden` on unauthorized closure.

### 4. The Worker-Stop Scenario
- **Domain State Integrity & Database Synchronization:**
  - Attachment state machine integration: statuses transition from `PENDING -> PROCESSING -> READY` (or `FAILED` upon exhausted retries).
  - The worker updates Prisma database records atomically.
  - Even if the process terminates mid-execution, database constraints prevent corrupted relations, and the failed-job hook marks exhausted retries as `FAILED`.

---

## 3. Shared Coverage & Collaboration (Engineers A & C Areas)

In addition to primary modules, both team members share responsibility for:
1. **Multi-Tenant Architecture (Engineer A area):** Ensuring Acme Facilities Management and Apex Properties remain strictly isolated.
2. **File Attachments & Inbound Processing (Engineer C area):** Supabase Object Storage signed URL generation and background thumbnail queuing.
