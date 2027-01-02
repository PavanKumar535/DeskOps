# DeskOps – Release Notes (`v2.0.0` Release Candidate)

## 1. Release Version & Baseline
- **Target Release:** `v2.0.0` (**Candidate — Tag Held Pending Release Gates**)
- **Previous Release:** `v1.0.0` (`175dd9f69ebd724c1f408ee3fbe1230e91c034b6`)
- **Current `main` Baseline:** `f2f4f6e` (`Merge pull request #22 from PavanKumar535/feature/sla-pause-resume`)
- **GitHub Actions CI (`main`):** Run `#53144599637` — **`SUCCESS`** (4/4 jobs passed)
- **Working Branch for Release Docs & DevOps Artifacts:** `chore/devops-v2-release-readiness`
- **Prepared By:** DevOps Engineer (Release, QA Automation & Platform Delivery)
- **Submission Deadline:** 7 January 2027, 11:59 PM IST

> See [`CHANGELOG.md`](./CHANGELOG.md) for the chronological list of changes and [`docs/devops/release-checklist.md`](./docs/devops/release-checklist.md) for remaining pre-tag gates.

---

## 2. New Functionality Delivered Since `v1.0.0`

| Feature / PR | Summary | Requirement |
|---|---|---|
| **SLA Delayed Jobs** (PRs `#15`, `#18`) | BullMQ `ticket-sla` queue/worker scheduling 75% warning & 100% escalation jobs with deterministic IDs, versioned rescheduling, optimistic concurrency (`slaVersion`), retries with exponential backoff, and graceful shutdown | `FR-2.03` |
| **SLA Pause & Resume + Manual Deadline API** (PR `#22`) | Pauses SLA clock when entering `ON_HOLD`, shifts remaining time on resume, and adds `PATCH /api/v1/tickets/:id/sla` with tenant & FR-1.08 store scoping | `FR-2.02` |
| **Business Hours Calendar & Holidays** (PR `#21`) | `Holiday` & `ShutdownWindow` Prisma models, `/api/v1/business-calendar` CRUD APIs, timezone/DST-aware SLA calculation, and `BusinessCalendar.tsx` UI | `FR-2.01` *(partial)* |
| **Team Auto-Assignment** (PR `#19`) | `Team` & `TeamMember` models with `ROUND_ROBIN` and `LEAST_LOADED` technician assignment strategies and availability flags | `FR-2.06` |
| **Organisation Management** (PR `#20`) | Unique `ORG-...` business codes, `GET`/`PATCH /api/v1/organisation`, audit logs, `npm run org:provision` CLI, and `OrganisationManagement.tsx` UI | Platform / Tenancy |
| **Worker Health & Staging Foundations** (PRs `#16`, `#17`) | `GET /health/worker` Redis/SLA worker readiness probe, distributed Redis rate limiting fallback, and staging test logins | `NFR-06`, `NFR-07` |
| **Phase 1 Known Issues Fixes** (PR `#12`) | Prevented reopening merged duplicate tickets (`ISS-05`), fixed `TicketDetail` Socket.IO race (`ISS-06`), updated stale release checklist reference (`ISS-07`) | Stability |

---

## 3. Client-Specific Rule Status (`FR-1.08` & `FR-2.08`)
- **FR-1.08 (Coppergate Retail Services — Verified & Implemented):**
  > *"Each ticket belongs to one physical store, and Store Managers can view and close tickets only for their assigned store, while Head Office users can view and close tickets across all stores within their organisation."*
  - Source: [`docs/technical-design.md`](./docs/technical-design.md) Section 3.3.
  - Dedicated automated test suite added: [`backend/tests/coppergateStoreAccessRule.test.ts`](./backend/tests/coppergateStoreAccessRule.test.ts) (**12/12 passed**).
  - No unnecessary changes made to existing RBAC, tenant isolation, or ticket logic.
- **FR-2.08 (Phase 2 Client-Specific Rule):**
  - **BLOCKED:** LogicVeda Team Workspace (`"Your client"`) is inaccessible from this environment. The Phase 2 client rule must be read, documented in one sentence, and covered by an automated test once authenticated access is available.

---

## 4. Testing Results Summary
Full report: [`docs/devops/testing-report.md`](./docs/devops/testing-report.md)
- **GitHub Actions CI (`main` `f2f4f6e`, run `#53144599637`):** `Frontend Build` ✅, `Backend Build & Test` ✅, `Docker Image Build` ✅, `Playwright End-to-End Tests` ✅.
- **Local Static Validation & Builds:** `prisma validate` ✅, `prisma generate` ✅, `backend npm run build` ✅, `frontend npm run build` ✅ (`673ms`), `frontend npm run lint` ✅.
- **Local Unit Tests (No DB/Redis required):** **6/6 files, 79/79 tests PASSED** (including `coppergateStoreAccessRule.test.ts` 12/12, `slaJobs.test.ts` 25/25, `sla/businessHours.test.ts` 12/12, `assignment.test.ts` 14/14, `ticketStateMachine.test.ts` 13/13, `docs.test.ts` 3/3).

---

## 5. Worker Interruption & Recovery Results
Full report: [`docs/devops/worker-recovery-report.md`](./docs/devops/worker-recovery-report.md)
- Unit-level atomic idempotency, tenant isolation, terminal-state rejection, and stale-version guards verified (**25/25 passed** in `slaJobs.test.ts`).
- Live `SIGKILL` recovery verifier script created at [`backend/scripts/verify-worker-recovery.mjs`](./backend/scripts/verify-worker-recovery.mjs).
- **Pending Live Execution:** Docker Desktop is stopped locally and staging `REDIS_URL` is currently unset (`workerModeEnabled: false`). Live Redis `SIGKILL` verification must be executed once Redis/PostgreSQL is available.

---

## 6. Performance Report (k6)
- **Report Link:** [`docs/devops/k6-performance-report.md`](./docs/devops/k6-performance-report.md)
- **k6 Test Script:** [`docs/devops/k6/deskops-load-test.js`](./docs/devops/k6/deskops-load-test.js)
- **Actual Evidence:** Local non-DB HTTP smoke benchmark (1,200 requests, concurrency 20, **0.00% error rate**, `405.3–920.0 req/s`, P95 `28.43–95.76 ms`).
- **Pending:** Full 50-VU DB-backed `k6` execution (requires `k6` CLI + running PostgreSQL/Redis).

---

## 7. Security Report (OWASP ZAP & Baseline Audit)
- **Report Link:** [`docs/devops/zap-security-report.md`](./docs/devops/zap-security-report.md)
- **Key Verified Findings:**
  - Backend Helmet security headers present on both staging and local API (`HSTS`, `CSP`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`).
  - `npm audit --omit=dev`: Backend **4** (`1 critical`: `cross-spawn`, `3 high`: `ws`, `mysql2` via Prisma CLI); Frontend **2** (`2 high`: `ws` via `engine.io-client`).
  - Staging `/health/db` returned HTTP `500` disclosing internal DB hostname (`dpg-dbvvfkflk1mc73c002s0-a`).
  - Staging frontend missing `CSP`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy`.
  - `app.ts` `CORS_ORIGIN` defaults to `"*"` with `credentials: true`; `errorHandler.ts` echoes raw `err.message` on `500`.
- **Pending:** Automated OWASP ZAP Docker baseline scan (Docker Desktop stopped locally).

---

## 8. Known Limitations & Phase 2 Scope Gaps
1. **Unimplemented Phase 2 PRD Requirements on `main`:** `FR-2.04` (JSON routing rules), `FR-2.05` (dry-run tester), `FR-2.07` (signed single-use satisfaction survey), `FR-2.08` (Team Workspace client rule), and `CR-2` (urgent 22:00–07:00 on-call paging).
2. **Staging Infrastructure Degradation:** `deskops-staging-db` is unreachable (`503 /ready`, `500 /health/db`), and `REDIS_URL` is unset (`workerModeEnabled: false`).
3. **Observability / DLQ:** No dead-letter queue admin view/replay endpoint (`NFR-06`) or Sentry/pino request-ID wiring (`NFR-08`) yet.
4. **OpenAPI Version:** `backend/src/docs/openapi.json` still lists `"version": "1.0.0"`.
5. **Phase 1 Deferred Items:** Concurrent CR-1 merge `SELECT ... FOR UPDATE` (`ISS-08`), inbound email `mergedIntoId` redirect (`ISS-09`), duplicate attachment transfer (`ISS-11`).

---

## 9. Deployment Information
Full report: [`docs/devops/deployment-report.md`](./docs/devops/deployment-report.md) | Rollback plan: [`docs/devops/rollback-plan.md`](./docs/devops/rollback-plan.md)
- **Production URL:** **Not yet provisioned / BLOCKED** (no production services or Render credentials configured).
- **Staging Frontend:** `https://deskops-frontend-staging.onrender.com` (`200 OK`)
- **Staging Backend:** `https://deskops-backend-staging.onrender.com` (`/health`: `200 OK`; `/ready`: `503`; `/health/worker`: `200` with Redis disabled)

---

## 10. Evidence-Backed Impact Estimate
- **Database Schema Footprint:** `6` additive migrations since `v1.0.0` (zero destructive `DROP TABLE` / `TRUNCATE` / `DELETE` statements); all existing tenant UUIDs, tickets, and users preserved safely.
- **Test Coverage Expansion:** Added `12` dedicated `FR-1.08` client-rule unit tests alongside existing `slaJobs.test.ts` (`25`), `sla/businessHours.test.ts` (`12`), `assignment.test.ts` (`14`), `ticketStateMachine.test.ts` (`13`), and `docs.test.ts` (`3`) — `79` fast local unit tests executing in `~8s` with zero external service dependency.
- **Operational Readiness Impact:** Identified `2` critical staging outages (`DATABASE_URL` unreachable, `REDIS_URL` unset), `3` backend/frontend security hardening items, and `6` vulnerable npm advisory packages prior to tagging `v2.0.0`, preventing premature broken production submission.
- **CR-2 Impact Estimate:** Because `CR-2` (22:00–07:00 urgent ticket on-call paging) is not yet implemented on `main`, a full effort estimate requires confirming the on-call roster schema and paging provider with the mentor before estimating final delivery.
