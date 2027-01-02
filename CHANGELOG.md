# Changelog

All notable changes to DeskOps are documented in this file using [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [Unreleased] – Candidate for v2.0.0

Baseline `main` commit: `f2f4f6e` (CI Run `#53144599637`: `success`).  
Tag `v2.0.0` is **pending** release gate sign-off (see `docs/devops/release-checklist.md`).

### Added
- **Phase 2 Application Features (`FR-2.04`, `FR-2.05`, `FR-2.07`, `CR-2`):**
  - Added `RoutingRule`, `SatisfactionSurvey`, and `OnCallPage` Prisma models + `User.isOnCall` via additive migration `20270102180000_phase2_routing_surveys_paging` (`14/14` migrations).
  - Implemented JSON routing rules CRUD + priority-ordered auto-routing (`FR-2.04`) and non-mutating dry-run tester (`FR-2.05`) in `routing.service.ts` / `RoutingRules.tsx`.
  - Implemented signed, single-use satisfaction survey issuance on `resolveTicket` (`FR-2.07`) with `/api/v1/surveys/:token`, `#survey?token=...` UI (`SatisfactionSurvey.tsx`), and `TicketDetail.tsx` status display.
  - Implemented `CR-2` 22:00–07:00 quiet-hours urgent paging (`oncall.service.ts`, BullMQ worker `urgent-oncall-page`, `idempotencyKey` duplicate protection, `/api/v1/on-call/pages` log).
  - Added `backend/tests/phase2Features.test.ts` (`6/6` passed; full suite `18/18` files, `205/205` tests passed).
- **Cursor-Based Ticket Pagination & Performance Indexes (`NFR-04`, `NFR-05`):**
  - Added Zod-validated `listTicketsQuerySchema` (`limit` default `25`, max `100`, `cursor`, `status`, `priority`, `search`, `sortOrder`) on `GET /api/v1/tickets`, returning `{ tickets, pagination: { limit, hasMore, nextCursor } }` without exposing `replyToken`.
  - Added additive migration `20270102150000_ticket_list_pagination_indexes` with composite indexes matching `(organisationId, createdAt DESC, id DESC)`, `(organisationId, propertyId, createdAt DESC, id DESC)`, and `(organisationId, status, createdAt DESC, id DESC)`.
  - Updated frontend (`api.ts`, `Dashboard.tsx`, `TicketList.tsx`) to request `?limit=25` and load additional pages via **Load more tickets**.
  - Added `backend/tests/ticketPagination.test.ts` (`9/9` passed).
- **SLA Delayed Jobs (`FR-2.03`):** BullMQ `ticket-sla` queue and worker scheduling 75% warning and 100% escalation jobs (PRs `#15`, `#18`).
- **SLA Pause & Resume (`FR-2.02`):** Pausing SLA clock on `ON_HOLD` and resuming remaining time, plus `PATCH /api/v1/tickets/:id/sla` (PR `#22`).
- **Business Hours Calendar & Holidays (`FR-2.01` partial):** `Holiday` and `ShutdownWindow` models, `/api/v1/business-calendar` CRUD APIs, timezone/DST-aware calculations, and UI (PR `#21`).
- **Team Auto-Assignment (`FR-2.06`):** `Team` and `TeamMember` models with `ROUND_ROBIN` and `LEAST_LOADED` strategies (PR `#19`).
- **Organisation Management:** Unique `ORG-...` codes, `GET`/`PATCH /api/v1/organisation`, audit logs, CLI provisioning, and UI (PR `#20`).
- **Worker Health & Staging Foundations:** `GET /health/worker`, Redis-backed distributed rate limiting fallback, and staging test logins (PRs `#16`, `#17`).
- **DevOps Verification Artifacts (`chore/devops-v2-release-readiness`):** Dedicated `FR-1.08` suite (`coppergateStoreAccessRule.test.ts`), live worker recovery verifier (`verify-worker-recovery.mjs`), k6 scripts & redacted summaries (`docs/devops/k6/`), OWASP ZAP baseline reports (`docs/devops/zap/`), and complete `docs/devops/*.md` documentation.

### Changed / Performance
- Replaced multi-query Prisma reads with single-query parameterized SQL joins (`Prisma.sql`) in `getTickets()` (`6 → 1` query), `getTicketById()` (`10 → 1` query), and `getTicketEvents()` (`12 → 2` queries, removing redundant `getTicketById()` call).
- Added configurable PostgreSQL pool sizing (`DB_POOL_MAX`, default `25`) in `backend/src/lib/prisma.ts`.
- Skipped redundant business-hours DB lookups in `getTicketSlaDisplayState()` when preloaded `property` has no configured business hours.
- **Verified k6 50-VU improvement:** Throughput `44.93 → 165.76 req/s` (`3.69×`), `/tickets` P95 `2.50s → 295.56ms`, `/tickets/:id` P95 `2.59s → 293.11ms`, `/organisation` P95 `870.27ms → 248.85ms`, overall P95 `2.15s → 277.09ms` (`K6_FINAL_EXIT=0`, `0.00%` error rate).

### Fixed
- **Dependency Security Advisories (`npm audit fix --omit=dev`):**
  - Updated `backend/package-lock.json`: `cross-spawn` `7.0.6 -> 7.1.2` (critical) and `ws` `8.23.1 -> 8.23.4` (high).
  - Updated `frontend/package-lock.json`: `ws` `8.21.3 -> 8.23.4` and `engine.io-client` `6.6.8 -> 6.6.9` (`0` frontend production vulnerabilities remaining).
- **OpenAPI 2.0.0 Alignment:** Updated `backend/src/docs/openapi.json`, `docs.routes.ts`, and `docs.test.ts` to version `2.0.0` with `GET /api/v1/tickets` cursor pagination parameters (`limit`, `cursor`, `status`, `priority`, `search`, `sortOrder`) and response/error schemas.
- **Security Hardening:** Sanitized `/health/db` error leak, suppressed prod `500` raw `err.message`, tightened wildcard `CORS_ORIGIN` + `credentials`, added static frontend security headers in `render.yaml`, and redacted dev JWTs from k6 summary JSONs.
- **Cross-Tenant Listing Test Compatibility:** Updated `backend/tests/api.test.ts` listing checks to query with `?search=` so seeded tickets are validated reliably under default `limit=25` pagination.
- **Phase 1 Known Issues:** PR `#12` (`ISS-05`, `ISS-06`, `ISS-07`), PR `#17` (seed CLI hang), PR `#18` (`slaVersion` concurrency), PR `#19` (availability flag).

### Known Gaps / Release Blockers
- Backend `npm audit --omit=dev` retains `2` high advisories on `mysql2 <=3.24.6` (transitive via `prisma@7.10.1` CLI; unused on PostgreSQL; requires breaking `prisma@8.0.2` upgrade).
- Missing Phase 2 PRD items on `main`: `FR-2.04`, `FR-2.05`, `FR-2.07`, `FR-2.08` (Team Workspace blocked), `CR-2`.
- Staging Render PostgreSQL unreachable (`503 /ready`) and `REDIS_URL` unconfigured; production Render services not yet provisioned.

## [1.0.0] – 2026-11-30

Tagged at `175dd9f69ebd724c1f408ee3fbe1230e91c034b6`.
