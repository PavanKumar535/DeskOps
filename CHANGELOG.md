# Changelog

All notable changes to DeskOps are documented in this file using [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased] – Candidate for v2.0.0

Baseline `main` commit: `f2f4f6e` (CI Run `#53144599637`: `success`).  
Tag `v2.0.0` is **pending** release gate sign-off (see `docs/devops/release-checklist.md`).

### Added
- **SLA Delayed Jobs (`FR-2.03`):** BullMQ `ticket-sla` queue and worker scheduling 75% warning (`sla-warning`) and 100% escalation (`sla-escalation`) jobs with versioned invalidation, retries with exponential backoff, and atomic DB guards (PRs `#15`, `#18`).
- **SLA Pause & Resume (`FR-2.02`):** Pausing SLA clock on `ON_HOLD` and resuming remaining time when leaving `ON_HOLD`, plus manual `PATCH /api/v1/tickets/:id/sla` endpoint (PR `#22`).
- **Business Hours Calendar & Holidays (`FR-2.01` partial):** `Holiday` and `ShutdownWindow` Prisma models, property business hours configuration APIs (`/api/v1/business-calendar`), timezone & DST-aware calculations, and `BusinessCalendar.tsx` UI (PR `#21`).
- **Team Auto-Assignment (`FR-2.06`):** `Team` and `TeamMember` models with `ROUND_ROBIN` and `LEAST_LOADED` assignment strategies and technician availability management (PR `#19`).
- **Organisation Management:** Unique human-readable organisation codes (`ORG-...`), profile management (`GET`/`PATCH /api/v1/organisation`), audit logging, CLI provisioning (`npm run org:provision`), and `OrganisationManagement.tsx` UI (PR `#20`).
- **Staging & Worker Health Probes:** `GET /health/worker` Redis/SLA worker readiness endpoint, Redis-backed distributed rate limiting fallback, and auto-seeded staging test logins (PRs `#16`, `#17`).
- **DevOps & Verification Artifacts (`chore/devops-v2-release-readiness`):**
  - Dedicated FR-1.08 client rule test file: `backend/tests/coppergateStoreAccessRule.test.ts`
  - Live worker recovery verification script: `backend/scripts/verify-worker-recovery.mjs`
  - k6 performance test script: `docs/devops/k6/deskops-load-test.js`
  - Reports under `docs/devops/` (`testing-report.md`, `worker-recovery-report.md`, `k6-performance-report.md`, `zap-security-report.md`, `release-checklist.md`, `deployment-report.md`, `rollback-plan.md`).

### Fixed
- **Phase 1 Known Issues:** Guarded `reopenTicket()` against reopening merged duplicate tickets (`ISS-05`), fixed `TicketDetail.tsx` Socket.IO loading race (`ISS-06`), updated stale PR reference in `v1.0.0-release-checklist.md` (`ISS-07`) (PR `#12`).
- **SLA Seed CLI Hang:** Decoupled SLA duration helper from BullMQ queue import (PR `#17`).
- **Assignment Availability Check:** Checked explicit `false` on technician availability flags (PR `#19`).
- **SLA Concurrency & Job Hardening:** Optimistic concurrency checks (`slaVersion`) across SLA mutations (PR `#18`).

### Known Gaps / Not Yet Delivered in `main`
- `FR-2.04` JSON routing rules engine.
- `FR-2.05` Routing rule dry-run tester.
- `FR-2.07` Satisfaction survey with signed single-use token.
- `FR-2.08` Phase 2 client-specific rule (Team Workspace access required).
- `CR-2` Urgent ticket 22:00–07:00 on-call paging.
- Staging Render `DATABASE_URL` unreachable (`503 /ready`) and `REDIS_URL` unconfigured (`workerModeEnabled: false`).

## [1.0.0] – 2026-11-30

Tagged at `175dd9f69ebd724c1f408ee3fbe1230e91c034b6`.

### Added
- Multi-tenant authentication, RBAC (`RESIDENT`, `STAFF`, `TECHNICIAN`, `ORG_ADMIN`), JWT revocation (`tokenVersion`), secure invitations, and strict tenant isolation.
- End-to-end ticket lifecycle state machine, event history timeline, comments (public/internal), and duplicate ticket merge (`CR-1`).
- Coppergate Retail Services store scoping rules (`FR-1.08`).
- Ticket attachments via Supabase Storage signed URLs and BullMQ thumbnail worker.
- Inbound email webhook and Socket.IO real-time updates.
- Interactive OpenAPI 3.0 documentation at `/docs` and `/openapi.json` with route-scoped CSP.
- Docker Compose, GitHub Actions CI/CD, and Render staging blueprint (`render.yaml`).
