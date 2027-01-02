# DeskOps – Release Notes (`v2.0.0` Release Candidate)

## 1. Release Version & Baseline
- **Target Release:** `v2.0.0` (**Candidate — Tag Held Pending Remaining Release Gates**)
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
| **JSON Routing Rules & Dry-Run Tester** *(this branch)* | `RoutingRule` model, `/api/v1/routing-rules` CRUD + `/dry-run`, priority-ordered JSON condition matching & auto-routing on ticket creation, `RoutingRules.tsx` UI | `FR-2.04`, `FR-2.05` |
| **Satisfaction Survey (Signed Single-Use Token)** *(this branch)* | `SatisfactionSurvey` model, automatic token issuance on `resolveTicket`, public `/api/v1/surveys/:token` + `#survey?token=...` UI, atomic single-use `409` guard | `FR-2.07` |
| **Urgent Night Paging (22:00–07:00)** *(this branch)* | `OnCallPage` model, timezone-aware `isInQuietHours`, BullMQ idempotent `urgent-oncall-page` job (`cr2-page_...` key), `/api/v1/on-call/pages` log | `CR-2` |
| **Cursor Pagination & Query Optimization** *(this branch)* | Cursor-based `GET /api/v1/tickets` (`limit=25` default, `100` max, filters/sort, omits `replyToken`), 3 additive composite indexes, `DB_POOL_MAX` pool tuning, single-query SQL joins for list/detail/events | `NFR-04`, `NFR-05` |
| **SLA Delayed Jobs** (PRs `#15`, `#18`) | BullMQ `ticket-sla` queue/worker scheduling 75% warning & 100% escalation jobs with versioned invalidation, retries with exponential backoff, and graceful shutdown | `FR-2.03` |
| **SLA Pause & Resume + Manual Deadline API** (PR `#22`) | Pauses SLA clock on `ON_HOLD`, restores remaining time on resume, adds `PATCH /api/v1/tickets/:id/sla` | `FR-2.02` |
| **Business Hours Calendar & Holidays** (PR `#21`) | `Holiday` & `ShutdownWindow` models, `/api/v1/business-calendar` CRUD, timezone/DST-aware calculation, `BusinessCalendar.tsx` | `FR-2.01` *(partial)* |
| **Team Auto-Assignment** (PR `#19`) | `Team` & `TeamMember` models with `ROUND_ROBIN` & `LEAST_LOADED` strategies | `FR-2.06` |
| **Organisation Management** (PR `#20`) | Unique `ORG-...` codes, `GET`/`PATCH /api/v1/organisation`, audit logs, `npm run org:provision`, UI | Platform / Tenancy |
| **Worker Health & Staging Foundations** (PRs `#16`, `#17`) | `GET /health/worker`, Redis-backed rate limiting fallback, staging test logins | `NFR-06`, `NFR-07` |
| **Phase 1 Stability Fixes** (PR `#12`) | Merge reopen guard (`ISS-05`), `TicketDetail` Socket.IO race fix (`ISS-06`), checklist doc fix (`ISS-07`) | Stability |
| **DevOps Security Hardening** *(this branch)* | Sanitized `/health/db` error response, suppressed prod `500` raw error messages, tightened wildcard `CORS_ORIGIN` + `credentials`, added Render frontend security headers | `NFR-07` |

---

## 3. Client-Specific Rule Status (`FR-1.08` & `FR-2.08`)
- **FR-1.08 (Phase 1 — Coppergate Retail Services, verified & implemented):**
  > *"Each ticket belongs to one physical store, and Store Managers can view and close tickets only for their assigned store, while Head Office users can view and close tickets across all stores within their organisation."*
  - Dedicated suite: [`backend/tests/coppergateStoreAccessRule.test.ts`](./backend/tests/coppergateStoreAccessRule.test.ts) (**12/12 passed**).
- **FR-2.08 (Phase 2 — LogicVeda Team Workspace → `"Your client"`):** **BLOCKED** pending authenticated Team Workspace access.

---

## 4. Testing Results
Full report: [`docs/devops/testing-report.md`](./docs/devops/testing-report.md)
- **GitHub Actions CI (`main` `f2f4f6e`, `#53144599637`):** `4/4` jobs green.
- **Local Full Automated Suite (Docker PostgreSQL 16 + Redis 7):** **18/18 backend test files, 205/205 tests PASSED** (`36.19s`), `14/14` Prisma migrations up to date, `prisma validate` ✅, `backend build` ✅, `frontend build` ✅ (`653ms`), `frontend lint` ✅.

---

## 5. Worker Recovery Results
Full report: [`docs/devops/worker-recovery-report.md`](./docs/devops/worker-recovery-report.md)
- **PASS** — Live `SIGKILL` recovery verified against Docker PostgreSQL + Redis/BullMQ (`WORKER_REC_EXIT=0`, re-verified post-optimization: `activeTicketEscalated: true`, `escalationEventCount: 1`, `noDuplicateEscalations: true`, `resolvedTicketUnescalated: true`, `tenantIsolationPreserved: true`).

---

## 6. Performance Report (k6 — NFR-05 PASSED)
- **Report Link:** [`docs/devops/k6-performance-report.md`](./docs/devops/k6-performance-report.md)
- **Real 50-VU, 90s `grafana/k6` Before vs After:**
  - `GET /api/v1/tickets` P95: `2.50s` → **`295.56ms`** (`8.5×` faster, payload `441 KB` → `27.9 KB`)
  - `GET /api/v1/tickets/:id` P95: `2.59s` → **`293.11ms`** (`8.8×` faster)
  - `GET /api/v1/organisation` P95: `870.27ms` → **`248.85ms`** (`3.5×` faster)
  - `GET /health` P95: `170.46ms` → **`119.11ms`**
  - Overall `http_req_duration` P95: `2.15s` → **`277.09ms`** (P50 `60.28ms`)
  - Throughput: `44.93 req/s` → **`165.76 req/s`** (`14,976` requests, **`0.00%` error rate**, **`14,977/14,977` checks passed**, **`K6_FINAL_EXIT=0`**)

---

## 7. Security Report (OWASP ZAP)
- **Report Link:** [`docs/devops/zap-security-report.md`](./docs/devops/zap-security-report.md)
- **Backend ZAP Baseline (`:5001/docs`):** `PASS: 61 · WARN: 7 · FAIL: 0`.
- **Frontend ZAP Baseline (`:5173/`):** `PASS: 60 · WARN: 8 · FAIL: 0`.
- **Dependency Audit (`npm audit --omit=dev`):** Resolved `cross-spawn` (`7.0.6 -> 7.1.2`, critical) and `ws` (`8.23.1`/`8.21.3 -> 8.23.4`, high). Frontend has `0` production vulnerabilities; backend has `0` critical and `2` high (`mysql2 <=3.24.6` via `prisma@7.10.1` CLI — unused on PostgreSQL, deferred to Prisma 8 upgrade).

---

## 8. Known Limitations & Remaining Release Gates
1. `FR-2.08` (Phase 2 client-specific rule from LogicVeda Team Workspace `"Your client"`) is blocked pending authenticated Team Workspace access.
2. Staging Render PostgreSQL unreachable (`503 /ready`) and `REDIS_URL` unset (`workerModeEnabled: false`).
3. Production Render services/credentials not yet provisioned; updated Phase 2 demo + feedback videos pending recording/upload.
4. `mysql2` transitive advisory under `prisma@7.10.1` CLI (unused on PostgreSQL; requires major `prisma@8.0.2` upgrade).

---

## 9. Deployment Information
Full report: [`docs/devops/deployment-report.md`](./docs/devops/deployment-report.md) | Rollback plan: [`docs/devops/rollback-plan.md`](./docs/devops/rollback-plan.md)
- **Production URL:** **BLOCKED / Not provisioned**
- **Staging Frontend:** `https://deskops-frontend-staging.onrender.com` (`200 OK`)
- **Staging Backend:** `https://deskops-backend-staging.onrender.com` (`/health`: `200`; `/ready`: `503`; `/health/worker`: `200` with Redis disabled)

---

## 10. Evidence-Backed Impact Estimate
- **Schema Safety:** `13` total additive migrations (`7` since `v1.0.0`, zero destructive SQL).
- **Query & Performance Impact:** `EXPLAIN ANALYZE` improved from `4.140 ms` (`Bitmap Heap Scan` + heapsort) to **`0.127 ms`** (`Index Scan using "Ticket_organisationId_createdAt_id_idx"`). Ticket list payload reduced **93.7%** (`440,976 B` → `27,894 B`). End-to-end 50-VU throughput rose **3.69×** (`44.93` → `165.76 req/s`) and P95 dropped **87%** (`2.15s` → `277.09ms`), clearing `NFR-05`.
- **CR-2 Impact Estimate:** Pending mentor confirmation of on-call roster format and paging provider.
