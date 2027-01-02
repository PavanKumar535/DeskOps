# DeskOps – Release Notes (`v2.0.0` Release Candidate)

## 1. Release Version & Baseline
- **Target Release:** `v2.0.0` (**Candidate — Tag Held Pending Mandatory Release Gates**)
- **Previous Release:** `v1.0.0` (`175dd9f69ebd724c1f408ee3fbe1230e91c034b6`)
- **Current `main` Baseline:** `f2f4f6e` (`Merge pull request #22 from PavanKumar535/feature/sla-pause-resume`)
- **GitHub Actions CI (`main`):** Run `#53144599637` — **`SUCCESS`** (4/4 jobs passed)
- **DevOps Working Branch:** `chore/devops-v2-release-readiness`
- **Submission Deadline:** 7 January 2027, 11:59 PM IST

> See [`CHANGELOG.md`](./CHANGELOG.md) and [`docs/devops/release-checklist.md`](./docs/devops/release-checklist.md).

---

## 2. New Functionality Delivered Since `v1.0.0`

| Feature / PR | Summary | Requirement |
|---|---|---|
| **SLA Delayed Jobs** (PRs `#15`, `#18`) | BullMQ `ticket-sla` queue/worker scheduling 75% warning & 100% escalation jobs with versioned invalidation, retries with exponential backoff, and graceful shutdown | `FR-2.03` |
| **SLA Pause & Resume + Manual Deadline API** (PR `#22`) | Pauses SLA clock on `ON_HOLD`, restores remaining time on resume, adds `PATCH /api/v1/tickets/:id/sla` | `FR-2.02` |
| **Business Hours Calendar & Holidays** (PR `#21`) | `Holiday` & `ShutdownWindow` models, `/api/v1/business-calendar` CRUD, timezone/DST-aware calculation, `BusinessCalendar.tsx` | `FR-2.01` *(partial)* |
| **Team Auto-Assignment** (PR `#19`) | `Team` & `TeamMember` models with `ROUND_ROBIN` & `LEAST_LOADED` strategies | `FR-2.06` |
| **Organisation Management** (PR `#20`) | Unique `ORG-...` codes, `GET`/`PATCH /api/v1/organisation`, audit logs, `npm run org:provision`, UI | Platform / Tenancy |
| **Worker Health & Staging Foundations** (PRs `#16`, `#17`) | `GET /health/worker`, Redis-backed rate limiting fallback, staging test logins | `NFR-06`, `NFR-07` |
| **Phase 1 Stability Fixes** (PR `#12`) | Merge reopen guard (`ISS-05`), `TicketDetail` Socket.IO race fix (`ISS-06`), checklist doc fix (`ISS-07`) | Stability |
| **DevOps Security Hardening** *(this branch)* | Sanitized `/health/db` error response, suppressed prod `500` raw error messages, tightened wildcard `CORS_ORIGIN` + `credentials`, added Render frontend security headers | `NFR-07` |

---

## 3. Client-Specific Rule Changes (`FR-1.08` & `FR-2.08`)
- **FR-1.08 (Phase 1 — Coppergate Retail Services, verified & implemented):**
  > *"Each ticket belongs to one physical store, and Store Managers can view and close tickets only for their assigned store, while Head Office users can view and close tickets across all stores within their organisation."*
  - Dedicated suite added: [`backend/tests/coppergateStoreAccessRule.test.ts`](./backend/tests/coppergateStoreAccessRule.test.ts) (**12/12 passed**).
- **FR-2.08 (Phase 2 — LogicVeda Team Workspace → `"Your client"`):**
  - **BLOCKED:** Authenticated Team Workspace access is unavailable in this environment. Do not substitute `FR-1.08` for `FR-2.08`.

---

## 4. Testing Results
Full report: [`docs/devops/testing-report.md`](./docs/devops/testing-report.md)
- **GitHub Actions CI (`main` `f2f4f6e`, `#53144599637`):** `Frontend Build` ✅, `Backend Build & Test` ✅, `Docker Image Build` ✅, `Playwright E2E` ✅.
- **Local Docker Compose Stack:** PostgreSQL 16 (`healthy`, `12/12` migrations applied, seeded), Redis 7 (`healthy`, `PONG`), rebuilt backend (`healthy`, `/ready` `200`, `/health/worker` `200`), frontend (`200`).
- **Local Full Automated Suite:** **16/16 backend test files, 190/190 tests PASSED** (`63.25s`), `prisma validate` ✅, `backend build` ✅, `frontend build` ✅, `frontend lint` ✅.

---

## 5. Worker Recovery Results
Full report: [`docs/devops/worker-recovery-report.md`](./docs/devops/worker-recovery-report.md)
- **PASS (Live `SIGKILL` against real Docker PostgreSQL + Redis/BullMQ):**
  - Run 1 (mid-active `active: 1`): `activeTicketEscalated: true`, `escalationEventCount: 1`, `noDuplicateEscalations: true`, `resolvedTicketUnescalated: true`, `tenantIsolationPreserved: true`.
  - Run 2 (isolated worker with `deskops-backend` stopped): Worker `#2` recovered all jobs, skipped `RESOLVED` (`ticket_terminal_status`) and spoofed cross-tenant (`ticket_not_found`) jobs, executed `warning` and `escalation` exactly once.

---

## 6. Performance Report (k6)
- **Report Link:** [`docs/devops/k6-performance-report.md`](./docs/devops/k6-performance-report.md)
- **Real 50-VU `grafana/k6` Result (`http://host.docker.internal:5001`, 90s):**
  - `4,076` requests (`44.93 req/s`), **`0.00%` HTTP failures**, **`4,077/4,077` checks passed (100%)**.
  - **NFR-05 Latency Thresholds FAILED (`K6_EXIT=99`):** `/health` P95 `170.46ms`, `/organisation` P95 `870.27ms`, `/tickets` P95 `2.50s`, `/tickets/:id` P95 `2.59s`.
  - **Root Cause:** `GET /api/v1/tickets` is unpaginated (`440,976 B` / `368` tickets per call, streaming **`367 MB`** in 90s). Cursor pagination (`NFR-04`) is required before v2.0.0 performance sign-off.

---

## 7. Security Report (OWASP ZAP)
- **Report Link:** [`docs/devops/zap-security-report.md`](./docs/devops/zap-security-report.md)
- **Backend ZAP Baseline (`:5001/docs`):** **`PASS: 61 · WARN: 7 · FAIL: 0`** (warnings scoped to `/docs` Swagger UI CDN CSP/SRI).
- **Frontend ZAP Baseline (`:5173/`):** **`PASS: 60 · WARN: 8 · FAIL: 0`** (header warnings addressed in `render.yaml` for Render deploys; CSP pending origin verification).
- **Hardening Applied:** `/health/db` error leak removed, prod `500` error messages sanitized, wildcard CORS + credentials tightened, `render.yaml` security headers added, dev JWT redacted from `docs/devops/k6/summary.json`.
- **Open Items:** `npm audit --omit=dev` (`4` backend: `cross-spawn` critical, `ws` high, `mysql2` high via Prisma CLI; `2` frontend: `ws` high).

---

## 8. Known Limitations & Remaining Release Gates
1. `k6` NFR-05 P95 latency (`< 300ms` at 50 VUs) requires cursor pagination on `GET /api/v1/tickets` (`NFR-04`).
2. `npm audit` vulnerabilities (`cross-spawn`, `ws`) require `npm audit fix` + CI verification.
3. Unimplemented Phase 2 PRD items on `main`: `FR-2.04`, `FR-2.05`, `FR-2.07`, `FR-2.08` (Team Workspace blocked), `CR-2` (22:00–07:00 urgent paging).
4. Staging Render PostgreSQL unreachable (`503 /ready`) and `REDIS_URL` unset (`workerModeEnabled: false`).
5. No DLQ admin view/replay endpoint (`NFR-06`) or Sentry/pino request-ID wiring (`NFR-08`) yet.
6. `backend/src/docs/openapi.json` version field still reads `"1.0.0"`.

---

## 9. Deployment Information
Full report: [`docs/devops/deployment-report.md`](./docs/devops/deployment-report.md) | Rollback plan: [`docs/devops/rollback-plan.md`](./docs/devops/rollback-plan.md)
- **Production URL:** **BLOCKED / Not provisioned**
- **Staging Frontend:** `https://deskops-frontend-staging.onrender.com` (`200 OK`)
- **Staging Backend:** `https://deskops-backend-staging.onrender.com` (`/health`: `200`; `/ready`: `503`; `/health/worker`: `200` with Redis disabled)

---

## 10. Evidence-Backed Impact Estimate
- **Schema Safety:** `12` total migrations (`6` additive since `v1.0.0`, zero destructive table drops/truncates); all applied cleanly against local Docker PostgreSQL without data loss.
- **Test & Reliability Proof:** `190/190` backend tests passing locally against live PostgreSQL + Redis, plus live `SIGKILL` recovery passing (`0` lost, `0` duplicated escalations).
- **Performance Impact Discovered:** Adding cursor pagination (`limit=25` vs `368` rows) cuts `GET /api/v1/tickets` payload size by **> 90%** (~`441 KB` → ~`30 KB`), directly targeting the `367 MB / 90s` event-loop saturation observed under 50 VUs.
- **CR-2 Impact Estimate:** Pending mentor confirmation of on-call roster format and paging provider.
