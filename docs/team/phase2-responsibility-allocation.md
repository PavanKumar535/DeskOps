# DeskOps – Phase 2 Team Responsibility Allocation (5-Member Plan)

**Document Version:** 1.0 (Draft for Team & Mentor Review)  
**Prepared by:** Pavan Kumar (`PavanKumar535`, Engineer D – Platform / Delivery)  
**Baseline Branch:** `main` (`ac6549f` / `v1.0.0` release `175dd9f`)  
**Status:** Ready for Mentor Confirmation & GitHub Projects Board Sync

---

## 1. Purpose

In Phase 1 (`v1.0.0`), DeskOps was built by two active repository contributors (`Paavan Ahuja` and `Pavan Kumar`) covering shared engineering tracks across Engineers A, B, C, and D (`docs/work-distribution.md`).

For **Phase 2**, work is split across **five team members** so that every member clearly owns:
1. **One primary product module** (feature/domain code and automated tests).
2. **One primary platform responsibility** (cross-cutting infrastructure, reliability, security, data integrity, or delivery capability).

This document defines module ownership, platform responsibilities, boundaries, cross-team dependencies, open ownership gaps requiring clarification, and import-ready tasks for the GitHub Projects board.

---

## 2. Team Roles & Repository Evidence

Inspection of `docs/work-distribution.md`, `docs/presentation/team-rehearsal-outline.md`, and repository commit history (`git shortlog -sne --all`) shows two confirmed contributors from Phase 1:

| Contributor Name | GitHub Handle | Phase 1 Role | Confirmed Repository Scope |
|---|---|---|---|
| **Paavan Ahuja** | `@paavan-278` | Primary Engineer B (+ shared Engineer A core domain) | Ticket lifecycle state machine, event history, comments, CR-1 merge, FR-1.08 store access, Prisma schema & backend APIs |
| **Pavan Kumar** | `@PavanKumar535` | Primary Engineer D (+ shared Engineer C infra) | Docker/Compose, GitHub Actions CI/CD, OpenAPI `/docs`, Render staging config, FR-1.08 verification/docs, release engineering |

**Gap Identified (Members 3, 4, and 5):**  
Names and GitHub usernames for the three additional Phase 2 team members are **not recorded anywhere in the repository** (`docs/`, PRs `#1`–`#11`, or contributor history). Rather than inventing names or guessing handles, those three slots are explicitly marked as `[TBD – Member 3]`, `[TBD – Member 4]`, and `[TBD – Member 5]` until confirmed by the team lead/mentor.

---

## 3. Master Responsibility Allocation Table

| Team Member | Engineer Role | Product Module | Platform Responsibility | Ownership |
|---|---|---|---|---|
| **Paavan Ahuja (`@paavan-278`)** | **Engineer B** – Core Domain & Ticketing | **Core Ticket Lifecycle, Comments & CR-1 Merge** (`ticket.service.ts`, `comment.service.ts`, `TicketDetail.tsx`, `Kanban`/`List` workflows) | **Relational Database Schema & Prisma Migrations** (`schema.prisma`, composite tenant foreign keys, optimistic concurrency & row-lock safety) | **Confirmed** (Phase 1 continuity) |
| **Pavan Kumar (`@PavanKumar535`)** | **Engineer D** – Platform / Delivery | **API Documentation (`/docs`), FR-1.08 Client Rules Governance & Release Verification** (`backend/src/docs/`, `RELEASE_NOTES.md`, test/audit compliance) | **CI/CD Pipelines, Docker Containerization & Release Delivery** (`.github/workflows/ci.yml`, `docker-compose.yml`, `render.yaml`, Playwright/Lighthouse gates) | **Confirmed** (Phase 1 continuity) |
| **`[TBD – Member 3]`** | **Engineer A** – Identity & Tenant Administration | **Authentication, User Invitations, Properties/Units & RBAC** (`auth.routes.ts`, signup/invite tokens, property/unit management endpoints & UI) | **Multi-Tenant Security Middleware & API Perimeter Hardening** (`requireAuth`, `tenantMiddleware`, Helmet headers, CORS policy, rate limiting, `tokenVersion`) | **Unassigned – Needs Confirmation** |
| **`[TBD – Member 4]`** | **Engineer C** – Media & Asynchronous Processing | **File Attachments & Cloud Object Storage Integration** (`attachment.service.ts`, `supabase.service.ts`, signed upload/download URLs & preview states) | **Queue Infrastructure, BullMQ Workers & Crash Recovery** (`thumbnail.worker.ts`, Redis queue health, lock renewal/stall detection & orphaned-job sweeper) | **Unassigned – Needs Confirmation** |
| **`[TBD – Member 5]`** | **Engineer E** – SLA, Inbound Email & Real-Time Alerts | **SLA Policies, Breach Tracking & Inbound Email / Real-Time Ticket Sync** (`schema.prisma` SLA models, `inbound-email.routes.ts`, `inbound-email.controller.ts`, Socket.IO UI/server events) | **Scheduled Job Reliability, Webhook Verification & Runtime Observability** (`INBOUND_EMAIL_WEBHOOK_SECRETS` HMAC verification, SLA breach scheduler, `/health` probes & operational logging) | **Unassigned – Needs Confirmation** |

---

## 4. Detailed Module Allocation

1. **Core Ticket Lifecycle, Comments & CR-1 Merge (`Paavan Ahuja` – Engineer B)**
   - Owns ticket creation, state transitions (`NEW -> TRIAGED -> ASSIGNED -> IN_PROGRESS -> ON_HOLD -> RESOLVED -> CLOSED -> REOPENED`), internal/public comments, watchers, duplicate merge logic (`mergeTickets`), and event audit trail (`TicketEvent`).
   - Phase 2 priorities: implement ordered PostgreSQL row-level locking (`SELECT ... FOR UPDATE`) for concurrent CR-1 merges (`ISS-08` / Risk `R-06`), decide attachment transfer scope (`ISS-11`), and preserve lifecycle E2E coverage.

2. **API Documentation (`/docs`), FR-1.08 Client Rules Governance & Release Verification (`Pavan Kumar` – Engineer D)**
   - Owns OpenAPI 3.0 specification accuracy (`backend/src/docs/openapi.json`), Swagger UI at `/docs`, FR-1.08 Coppergate compliance documentation/regression tracking, and release readiness artifacts (`RELEASE_NOTES.md`, release checklists).
   - Phase 2 priorities: keep `/docs` synchronized with new SLA and Phase 2 API endpoints, verify Phase 1 known issues closure on CI and staging, and manage `v1.x` release verification.

3. **Authentication, User Invitations, Properties/Units & RBAC (`[TBD – Member 3]` – Engineer A)**
   - Owns login/logout/signup flows, `UserInvitation` lifecycle, organisation/property/unit CRUD endpoints (`tenant.routes.ts`), resident-to-unit assignment locking, and role permission matrix maintenance (`RESIDENT`, `STAFF`, `TECHNICIAN`, `ORG_ADMIN`).

4. **File Attachments & Cloud Object Storage Integration (`[TBD – Member 4]` – Engineer C)**
   - Owns attachment metadata (`Attachment` model), upload validation, Supabase Storage integration (`supabase.service.ts`), signed URL issuance, and thumbnail state transitions (`PENDING -> PROCESSING -> READY / FAILED`).

5. **SLA Policies, Breach Tracking & Inbound Email / Real-Time Ticket Sync (`[TBD – Member 5]` – Engineer E)**
   - Owns Phase 2 SLA policy configuration, response/resolution deadline calculation, breach alerts (`ISS-10`), inbound email parsing/reply-token routing (`ISS-09` `mergedIntoId` resolution), and Socket.IO event consistency across frontend/backend.

---

## 5. Detailed Platform Responsibility Allocation

1. **Relational Database Schema & Prisma Migrations (`Paavan Ahuja` – Engineer B)**
   - Reviews all Prisma schema changes, ensures `@@unique([id, organisationId])` composite tenant constraints on new models (such as SLA tables), validates non-destructive migrations, and prevents concurrent write corruption.

2. **CI/CD Pipelines, Docker Containerization & Release Delivery (`Pavan Kumar` – Engineer D)**
   - Maintains `.github/workflows/ci.yml` (`Backend Build & Test`, `Frontend Build`, `Playwright End-to-End Tests`, `Docker Image Build`), local Docker Compose stacks, `render.yaml` deployment blueprints, and automated Lighthouse quality checks.

3. **Multi-Tenant Security Middleware & API Perimeter Hardening (`[TBD – Member 3]` – Engineer A)**
   - Maintains JWT signing/revocation (`tokenVersion`), `requireAuth`, `tenantMiddleware`, cross-tenant leakage tests (`crossTenantIsolation.test.ts`), Helmet CSP rules, `CORS_ORIGIN` rules, and login/API rate limiting.

4. **Queue Infrastructure, BullMQ Workers & Crash Recovery (`[TBD – Member 4]` – Engineer C)**
   - Maintains Redis connection resilience, BullMQ worker lifecycle (`thumbnail.worker.ts`), graceful `SIGTERM`/`SIGINT` shutdown, retry/backoff policies, idempotency verification, and Phase 2 stuck-`PROCESSING` reconciliation (`ISS-12`).

5. **Scheduled Job Reliability, Webhook Verification & Runtime Observability (`[TBD – Member 5]` – Engineer E)**
   - Maintains inbound email webhook signature verification (`INBOUND_EMAIL_WEBHOOK_SECRETS`), reliable periodic SLA breach checks (multi-instance safe locking), `/health` dependency checks, and structured error/audit logging (`AuditLog`, `IdempotencyKey`).

---

## 6. Ownership Boundaries

To avoid merge conflicts and split ownership cleanly:

- **Backend Route Split (`backend/src/routes/`):**
  - `auth.routes.ts` & property/unit/user handlers in `tenant.routes.ts` -> **Engineer A** (`[TBD – Member 3]`)
  - Ticket/comment/merge handlers in `tenant.routes.ts` & `ticket.service.ts` -> **Engineer B** (`Paavan Ahuja`)
  - Attachment upload/download handlers -> **Engineer C** (`[TBD – Member 4]`)
  - `inbound-email.routes.ts` & future `sla.routes.ts` -> **Engineer E** (`[TBD – Member 5]`)
  - `backend/src/docs/` & `health.routes.ts` deployment readiness -> **Engineer D** (`Pavan Kumar`)
- **Cross-Cutting Approval Rule:**
  - Any schema migration requires **Engineer B** schema review + **Engineer D** CI migration verification.
  - Any change to `requireAuth`, `tenantMiddleware`, or CSP/CORS requires **Engineer A** + **Engineer D** review.
  - New endpoints require OpenAPI schema updates coordinated with **Engineer D**.

---

## 7. Dependencies Between Members

```mermaid
flowchart LR
    A["Engineer A: Auth & Tenant Perimeter"] -->|"Provides req.user, req.tenantId & RBAC"| B["Engineer B: Ticketing & Prisma Schema"]
    A -->|"Provides JWT & CORS/CSP guarantees"| E["Engineer E: SLA, Inbound Email & Realtime"]
    B -->|"Provides Ticket, Comment & MergedIntoId contracts"| C["Engineer C: Attachments & BullMQ Workers"]
    B -->|"Provides Ticket states & Schema governance"| E
    D["Engineer D: CI/CD, Docker, OpenAPI & Releases"] -->|"Enforces CI gates, OpenAPI & deploy pipeline"| A
    D -->|"Enforces CI gates, OpenAPI & deploy pipeline"| B
    C -->|"Exposes queue health & retry telemetry"| D
    E -->|"Exposes webhook/SLA endpoints & health status"| D
```

Key sequential dependencies:
1. **Engineer E -> Engineer B:** Phase 2 SLA policy/breach schema tables (`ISS-10`) depend on Engineer B's Prisma schema conventions (`@@unique([id, organisationId])`) and ticket state transition hooks (`TRIAGED`, `RESOLVED`, `CLOSED`, `REOPENED`).
2. **Engineer E -> Engineer B (CR-1):** Resolving `ISS-09` (redirecting inbound email replies from `mergedIntoId`) depends on Engineer B's CR-1 merge invariants (`mergedIntoId`, closed duplicate state).
3. **Engineer C -> Engineer D:** Worker stall-recovery rehearsal (`worker-stop-rehearsal.md`) and reconciliation sweeper telemetry (`ISS-12`) integrate with Engineer D's Docker Compose and Render service definitions.
4. **Engineers A, B, C, E -> Engineer D:** All endpoint additions/modifications require corresponding OpenAPI contract updates (`/docs`) and passing CI suites before release tagging.

---

## 8. Unassigned or Unclear Responsibilities Requiring Clarification

Please confirm the following items during sprint planning:

1. **Assign Actual Names & GitHub Handles for Members 3, 4, and 5:**  
   Confirm which teammates will fill the **Engineer A**, **Engineer C**, and **Engineer E** rows above.
2. **CR-1 Attachment Merge Policy (`ISS-11`):**  
   Clarify whether **Engineer B** (merge logic) or **Engineer C** (attachment/storage keys) owns moving or re-linking attachments when a duplicate ticket is merged in Phase 2.
3. **Production Deployment Ownership (`render.yaml`):**  
   Confirm whether Render production deployment and dashboard secret rotation (`SUPABASE_*`, `INBOUND_EMAIL_WEBHOOK_SECRETS`) belong strictly to **Engineer D** or are co-managed with another teammate, given Week 4 instructions separated Render production deployment from Engineer D's release tagging task.
4. **SLA Worker Hosting Decision (`ISS-10`):**  
   Clarify whether SLA deadline monitoring will reuse **Engineer C's** BullMQ/Redis worker container or run as an independent scheduled worker managed by **Engineer E**.

---

## 9. GitHub Projects Board Update Status

### Current Board Access Status
- **Board Updated Automatically?** **No (Access Blocked in Environment).**
- **Verified Reason:** Running `gh auth status` returned exit code `1` (`You are not logged into any GitHub hosts`), and unauthenticated GitHub API requests to `/collaborators` returned `HTTP 401: Requires authentication`. Therefore, reading or modifying the team GitHub Projects board directly via API/CLI was not possible without interactive GitHub credentials.
- **Safety Guarantee:** No existing board items or assignments were overwritten or deleted.

### Import-Ready Task Allocation (For GitHub Projects Board)

Once authenticated on GitHub, add or update the following five parent tasks on the DeskOps Projects board (preserving existing completed Phase 1 cards):

| Card ID | Task Title | Assigned Member | Product Module | Platform Responsibility | Dependencies |
|---|---|---|---|---|---|
| **P2-TASK-01** | Phase 2 – Core Ticketing, Comments, CR-1 Lock Hardening & Prisma Schema | `Paavan Ahuja (@paavan-278)` | Core Ticket Lifecycle, Comments & CR-1 Merge | Relational Database Schema & Prisma Migrations | Coordinates with `P2-TASK-04`, `P2-TASK-05` |
| **P2-TASK-02** | Phase 2 – CI/CD Quality Gates, OpenAPI `/docs`, FR-1.08 Governance & Release Readiness | `Pavan Kumar (@PavanKumar535)` | OpenAPI `/docs`, FR-1.08 Client Rules & Release Verification | CI/CD Pipelines, Docker & Release Delivery | Integrates outputs from all tasks |
| **P2-TASK-03** | Phase 2 – Auth, Invitations, Tenant Perimeter & Security Middleware | `[TBD – Member 3]` (Engineer A) | Auth, Invitations, Properties/Units & RBAC | Multi-Tenant Security Middleware & API Perimeter | Upstream to `P2-TASK-01`, `P2-TASK-05` |
| **P2-TASK-04** | Phase 2 – Attachments, Supabase Storage & BullMQ Worker Recovery | `[TBD – Member 4]` (Engineer C) | File Attachments & Supabase Storage | Queue Infrastructure, BullMQ Workers & Crash Recovery | Coordinates with `P2-TASK-01`, `P2-TASK-02` |
| **P2-TASK-05** | Phase 2 – SLA Engine, Inbound Email Reply Routing & Webhook Observability | `[TBD – Member 5]` (Engineer E) | SLA Policies, Inbound Email & Real-Time Sync | Scheduled Jobs, Webhook Verification & Observability | Depends on `P2-TASK-01`, `P2-TASK-03` |

#### Task Descriptions & Acceptance Criteria (Copy-Paste Ready)

- **`P2-TASK-01` (`Paavan Ahuja` – Engineer B)**
  - **Description:** Harden CR-1 `mergeTickets()` with ordered PostgreSQL `SELECT ... FOR UPDATE` row locking (`ISS-08`), finalize attachment handling scope (`ISS-11`), and review all Phase 2 Prisma schema migrations for tenant composite key compliance.
  - **Acceptance Criteria:** Concurrent cross-merge integration tests pass in CI without race conditions or deadlocks; zero breaking changes to ticket lifecycle state machine; all new schema tables enforce `organisationId` isolation.

- **`P2-TASK-02` (`Pavan Kumar` – Engineer D)**
  - **Description:** Maintain CI/CD (`Backend Build & Test`, `Frontend Build`, `Playwright E2E`, `Docker Build`), keep OpenAPI `/docs` and `/openapi.json` aligned with Phase 2 API routes, verify FR-1.08 client rule regressions, and maintain release notes (`RELEASE_NOTES.md`).
  - **Acceptance Criteria:** CI passes on all release candidate PRs; `/docs` matches live API routes and schemas; Docker builds and Lighthouse/E2E gates remain green.

- **`P2-TASK-03` (`[TBD – Member 3]` – Engineer A)**
  - **Description:** Maintain user authentication, invitation flows, property/unit management endpoints, and multi-tenant API security perimeter (`requireAuth`, `tenantMiddleware`, CORS, Helmet CSP, rate limiting).
  - **Acceptance Criteria:** All cross-tenant isolation tests pass (`403`/`404` without data leakage); resident unit scoping and JWT `tokenVersion` revocation verified by automated tests.

- **`P2-TASK-04` (`[TBD – Member 4]` – Engineer C)**
  - **Description:** Maintain attachment upload/download signed URLs (`supabase.service.ts`) and BullMQ Redis worker reliability (`thumbnail.worker.ts`), including Phase 2 recovery/sweeper handling for orphaned `PROCESSING` attachments (`ISS-12`).
  - **Acceptance Criteria:** Safe mid-job termination recovers cleanly on worker restart without duplicate data corruption; stalled/orphaned attachments transition deterministically; tests cover missing storage config (`503`).

- **`P2-TASK-05` (`[TBD – Member 5]` – Engineer E)**
  - **Description:** Design and implement Phase 2 SLA policy configuration, target response/resolution deadlines, breach tracking (`ISS-10`), `mergedIntoId` inbound email redirect (`ISS-09`), and HMAC webhook / Socket.IO reliability.
  - **Acceptance Criteria:** SLA response/resolution targets and breach detection covered by automated unit and integration tests; inbound email replies verify webhook signatures and route safely on merged tickets.

### Manual Steps to Update the GitHub Projects Board

1. Open the repository's GitHub **Projects** tab in a signed-in browser (or run `gh auth login` locally with `project` scope).
2. Confirm the names/handles for Members 3, 4, and 5 and replace `[TBD – Member 3/4/5]`.
3. Create the five Phase 2 items (`P2-TASK-01` through `P2-TASK-05`) above — **do not overwrite or delete existing Phase 1 tasks**.
4. Add custom fields (if enabled on the board): **Product Module**, **Platform Responsibility**, and **Dependencies**, matching Section 3 and the table above.
5. Link `P2-TASK-05` to `P2-TASK-01` and `P2-TASK-03` as blocked/dependent tasks, and tag **P2-TASK-02** as the integration/release checkpoint.
