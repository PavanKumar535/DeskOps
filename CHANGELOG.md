# Changelog

All notable changes to DeskOps are documented in this file using [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased] – Candidate for v2.0.0

Baseline `main` commit: `f2f4f6e` (CI Run `#53144599637`: `success`).  
Tag `v2.0.0` is **pending** release gate sign-off (see `docs/devops/release-checklist.md`).

### Added
- **SLA Delayed Jobs (`FR-2.03`):** BullMQ `ticket-sla` queue and worker scheduling 75% warning and 100% escalation jobs with versioned invalidation, exponential backoff retries, and atomic DB guards (PRs `#15`, `#18`).
- **SLA Pause & Resume (`FR-2.02`):** Pausing SLA clock on `ON_HOLD` and resuming remaining time, plus `PATCH /api/v1/tickets/:id/sla` (PR `#22`).
- **Business Hours Calendar & Holidays (`FR-2.01` partial):** `Holiday` and `ShutdownWindow` Prisma models, `/api/v1/business-calendar` CRUD APIs, timezone/DST-aware calculations, and `BusinessCalendar.tsx` UI (PR `#21`).
- **Team Auto-Assignment (`FR-2.06`):** `Team` and `TeamMember` models with `ROUND_ROBIN` and `LEAST_LOADED` strategies (PR `#19`).
- **Organisation Management:** Unique `ORG-...` codes, `GET`/`PATCH /api/v1/organisation`, audit logging, CLI provisioning (`npm run org:provision`), and `OrganisationManagement.tsx` UI (PR `#20`).
- **Worker Health & Staging Foundations:** `GET /health/worker`, Redis-backed distributed rate limiting fallback, and staging test logins (PRs `#16`, `#17`).
- **DevOps Verification & Evidence Artifacts (`chore/devops-v2-release-readiness`):**
  - Dedicated `FR-1.08` client rule suite: `backend/tests/coppergateStoreAccessRule.test.ts` (`12/12` passed).
  - Live BullMQ worker `SIGKILL` recovery verifier: `backend/scripts/verify-worker-recovery.mjs` (passed on Docker Postgres + Redis).
  - Real `grafana/k6` 50-VU load test script & redacted summary (`docs/devops/k6/deskops-load-test.js`, `summary.json`).
  - Real OWASP ZAP Docker baseline HTML & JSON reports (`docs/devops/zap/`).
  - Release, testing, worker recovery, performance, security, deployment, and rollback docs under `docs/devops/`.

### Fixed
- **Security Hardening (`chore/devops-v2-release-readiness`):**
  - Removed raw Prisma error / hostname leak from `GET /health/db` (`backend/src/routes/health.routes.ts`).
  - Suppressed raw `err.message` on HTTP `500+` responses in `NODE_ENV=production` (`backend/src/middleware/errorHandler.ts`).
  - Disabled `credentials: true` when `CORS_ORIGIN` falls back to `"*"` and blocked wildcard cross-origin requests in production (`backend/src/app.ts`).
  - Added `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy` static headers to `render.yaml`.
  - Redacted dev JWT from `docs/devops/k6/summary.json` and internal Render DB hostname from docs.
- **Phase 1 Known Issues:** Guarded `reopenTicket()` against merged duplicate tickets (`ISS-05`), fixed `TicketDetail.tsx` Socket.IO race (`ISS-06`), fixed checklist PR reference (`ISS-07`) (PR `#12`).
- **SLA Seed CLI Hang:** Decoupled SLA duration helper from BullMQ queue import (PR `#17`).
- **Assignment Availability Check:** Explicit `false` check on technician availability flags (PR `#19`).
- **SLA Concurrency & Job Hardening:** Optimistic concurrency (`slaVersion`) across SLA mutations (PR `#18`).

### Known Gaps / Release Blockers
- `k6` NFR-05 latency thresholds failed (`K6_EXIT=99`) due to unpaginated `GET /api/v1/tickets` (`441 KB` / `368` rows).
- `npm audit --omit=dev` advisories (`cross-spawn` critical, `ws` high) pending `npm audit fix` + CI verification.
- Missing Phase 2 PRD items on `main`: `FR-2.04`, `FR-2.05`, `FR-2.07`, `FR-2.08` (Team Workspace blocked), `CR-2`.
- Staging Render PostgreSQL unreachable (`503 /ready`) and `REDIS_URL` unconfigured (`workerModeEnabled: false`).

## [1.0.0] – 2026-11-30

Tagged at `175dd9f69ebd724c1f408ee3fbe1230e91c034b6`.

### Added
- Multi-tenant authentication, RBAC, JWT revocation (`tokenVersion`), secure invitations, and strict tenant isolation.
- End-to-end ticket lifecycle state machine, event history timeline, comments (public/internal), and duplicate ticket merge (`CR-1`).
- Coppergate Retail Services store scoping rules (`FR-1.08`).
- Ticket attachments via Supabase Storage signed URLs and BullMQ thumbnail worker.
- Inbound email webhook and Socket.IO real-time updates.
- Interactive OpenAPI 3.0 documentation at `/docs` and `/openapi.json` with route-scoped CSP.
- Docker Compose, GitHub Actions CI/CD, and Render staging blueprint (`render.yaml`).
