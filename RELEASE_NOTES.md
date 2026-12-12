# DeskOps – Release Notes Draft

## Release Information
- Previous release: v1.0.0 (`175dd9f69ebd724c1f408ee3fbe1230e91c034b6`)
- Current phase: Phase 2
- Status: Draft
- Prepared by: Pavan Kumar (Engineer D – Platform / Delivery)
- Target branch: `main` (`ac6549f` baseline)

> **Source Audit Note:** No standalone Phase 1 review notes file, `CHANGELOG.md`, or GitHub Issues existed in the repository (`0` standalone issues via GitHub API; PRs `#1`–`#11` all merged). The inventory below was compiled directly from Phase 1 design and release documentation (`docs/CR-1-impact-estimate.md`, `docs/technical-design.md`, `docs/release/test-report.md`, `docs/release/v1.0.0-release-checklist.md`, `docs/deployment-configuration.md`), Phase 1 stability commits in PR `#11`, and direct inspection of the `v1.0.0` / `main` codebase.

---

## Issues Investigated

| Issue ID | Description | Source | Status | Verification |
|---|---|---|---|---|
| **ISS-01** | Global Helmet CSP weakened across API routes to support Swagger UI CDN on `/docs` | Week 4 PR `#8` security review (`backend/src/app.ts`) | **Already Fixed** | Route-scoped `swaggerCsp` verified via `tests/docs.test.ts` (`3/3` passed) and merged in PR `#8` |
| **ISS-02** | Phase 1 frontend critical stability, resident unit lock, `REOPENED -> TRIAGED` deadlock, JWT logout revocation, and API/socket resilience | Commit `ab8ddd1` & `2878af0` (PR `#11`) | **Already Fixed** | Verified in PR `#11` CI (`98/98` backend tests) and local `frontend-stability.spec.ts` |
| **ISS-03** | Unhandled Redis `ECONNREFUSED` stderr noise when Redis is offline, HTTP `500` instead of `503` on missing Supabase config, and Store Manager `/api/v1/properties` default store mismatch | `main` (`29037ed`), `thumbnail.queue.ts`, `supabase.service.ts`, `tenant.routes.ts` | **Already Fixed** | Verified locally (`tests/docs.test.ts` clean output, `tsc` build `0`) |
| **ISS-04** | Root `README.md` lacked project run/setup instructions required for release handoff | `main` (`ac6549f`) | **Already Fixed** | Verified in `README.md` and CI Run `#47873386997` (`success`) |
| **ISS-05** | CR-1 merged duplicate tickets could be reopened via `POST /api/v1/tickets/:id/reopen` if `reopenUntil` was populated (`R-04`) | `docs/CR-1-impact-estimate.md` Risk `R-04`; `backend/src/services/ticket.service.ts` (`reopenTicket`, `mergeTickets`) | **Fixed (Pending PR Merge)** | Added `mergedIntoId` guard in `reopenTicket()`, cleared `reopenUntil` on merge, and added test in `backend/tests/ticketMerge.test.ts`; `tsc` passes locally, full DB test requires PostgreSQL/CI |
| **ISS-06** | `TicketDetail` stays on infinite loading spinner if Socket.IO `ticket:changed` triggers `refreshTicketInBackground()` while initial load is in flight; `record-demo-video.mjs` also fails with outdated pre-PR `#11` UI selectors and lacks config validation | Reproduced locally on `frontend/src/components/tickets/TicketDetail.tsx` & `frontend/scripts/record-demo-video.mjs` | **Fixed (Pending PR Merge)** | `TicketDetail` race fix verified via new Playwright regression test (`12/12` passed in `frontend-stability.spec.ts`); `record-demo-video.mjs` config validation and `eslint` verified |
| **ISS-07** | Stale/non-existent `Pull Request #14` reference in `docs/release/v1.0.0-release-checklist.md` | `docs/release/v1.0.0-release-checklist.md` line 3 | **Fixed (Pending PR Merge)** | Updated text to accurately reference merged PRs `#8`–`#11` and `v1.0.0` (`175dd9f`) |
| **ISS-08** | CR-1 concurrent merge row-level locking (`SELECT ... FOR UPDATE`) not implemented (`R-06`) | `docs/CR-1-impact-estimate.md` Section 3.3 & Risk `R-06`; `ticket.service.ts` (`mergeTickets`) | **Known Issue – Not Fixed** | Code inspection confirms plain `tx.ticket.findFirst` inside `$transaction` |
| **ISS-09** | Inbound email replies referencing a merged duplicate ticket's `replyToken` do not redirect to `mergedIntoId` | `docs/CR-1-impact-estimate.md` Section 8.2 Assumption 2; `inbound-email.controller.ts` | **Known Issue – Not Fixed** | Code inspection confirms comments attach to `ticket.id` directly |
| **ISS-10** | Automated SLA policy models, response/resolution deadlines, and breach tracking not implemented | `backend/prisma/schema.prisma`, `docs/release/test-report.md` | **Known Issue – Not Fixed** | Schema inspection confirms no SLA tables/timers exist in Phase 1 |
| **ISS-11** | Duplicate ticket attachments remain linked to closed duplicate ticket after CR-1 merge | `docs/CR-1-impact-estimate.md` Section 8.2 Assumption 1; `ticket.service.ts` (`mergeTickets`) | **Known Issue – Not Fixed** | Code inspection confirms only `Comment` and `TicketWatcher` records move |
| **ISS-12** | Stuck `PROCESSING` attachment reconciliation sweeper missing; staging optional env secrets (`SUPABASE_*`, `INBOUND_EMAIL_WEBHOOK_SECRETS`) require manual Render sync | `docs/deployment-configuration.md`, `render.yaml`, `thumbnail.worker.ts` | **Known Issue – Not Fixed** | Inspected `render.yaml` (`sync: false`) and `thumbnail.worker.ts` |

---

## Fixed Issues

| Issue ID | Description | Root Cause | Fix Applied | Tests | Pull Request |
|---|---|---|---|---|---|
| **ISS-01** | Global Helmet CSP allowed inline/CDN scripts across all API routes | `app.use(helmet({ contentSecurityPolicy: ... }))` was applied globally instead of only `/docs` | Restored default `app.use(helmet())` in `app.ts` and moved `swaggerCsp` to `GET /docs` in `backend/src/docs/docs.routes.ts` | `backend/tests/docs.test.ts` (`3/3` passed) | [PR #8](https://github.com/PavanKumar535/DeskOps/pull/8) (**Merged**) |
| **ISS-02** | Resident unit selection scoping, `REOPENED` transition deadlock, logout JWT revocation, and frontend render error resilience | Residents could choose non-assigned properties; reopened tickets stayed in `REOPENED`; logout did not invalidate tokens; missing React error boundary | Locked resident unit in `CreateTicketModal.tsx`, transitioned `CLOSED -> TRIAGED` on reopen, added `tokenVersion` migration, rate limiting, and `ErrorBoundary.tsx` | PR `#11` CI (`98/98` backend tests passed), `frontend-stability.spec.ts` | [PR #11](https://github.com/PavanKumar535/DeskOps/pull/11) (**Merged**) |
| **ISS-05** | Merged duplicate tickets could be reopened when `reopenUntil` was set | `reopenTicket()` did not check `ticket.mergedIntoId`, and `mergeTickets()` did not clear `reopenUntil` | Added `if (ticket.mergedIntoId)` guard returning `400` in `reopenTicket()` and set `reopenUntil: null` in `mergeTickets()` (`backend/src/services/ticket.service.ts`) | Added test in `backend/tests/ticketMerge.test.ts`; `tsc` build passes (`0`); DB execution pending CI / PostgreSQL | **Pending** (`fix/phase1-known-issues` -> `main`) |
| **ISS-06** | `TicketDetail` stuck on loading spinner during Socket.IO background sync race; demo recording script broken by PR `#11` UI changes and missing config validation | `refreshTicketInBackground()` incremented `detailRequestSeqRef` causing `loadInitial()` to skip `setLoading(false)`, without calling `setLoading(false)` itself; `record-demo-video.mjs` used removed selectors | Added `setError(null)` and `setLoading(false)` in `refreshTicketInBackground()` (`TicketDetail.tsx`); added `validateConfig()` and updated UI selectors in `frontend/scripts/record-demo-video.mjs` | Added `TicketDetail` Socket.IO race test in `frontend/tests/e2e/frontend-stability.spec.ts` (`12/12` passed); `eslint` (`0`), `vite build` (`0`), config validation (`exit 1` on bad URLs) | **Pending** (`fix/phase1-known-issues` -> `main`) |
| **ISS-07** | Stale reference to non-existent `Pull Request #14` in `v1.0.0` checklist | Placeholder PR number was not updated after Week 4 PRs merged | Updated `docs/release/v1.0.0-release-checklist.md` to reference merged PRs `#8`–`#11` and `v1.0.0` (`175dd9f`) | Documentation inspection & `git diff --check` | **Pending** (`fix/phase1-known-issues` -> `main`) |

---

## Known Issues – Not Fixed

| Issue ID | Description | Reason Not Fixed | Impact | Next Action |
|---|---|---|---|---|
| **ISS-08** | CR-1 `mergeTickets()` lacks PostgreSQL `SELECT ... FOR UPDATE` row-level locking (`R-06`) | Requires live PostgreSQL multi-worker concurrency tests to validate lock ordering without deadlocks (local Docker DB is offline) | Medium — simultaneous cross-merges (`A->B` & `B->A`) could race | Implement ordered `SELECT ... FOR UPDATE` locks with concurrency test in Phase 2 |
| **ISS-09** | Inbound email replies to merged duplicate tickets do not resolve `mergedIntoId` | Requires Phase 2 product decision on cross-store/unit reply authorization when redirecting to target ticket | Low/Medium — email replies attach to the closed duplicate ticket | Design and verify `mergedIntoId` redirect in Phase 2 inbound email milestone |
| **ISS-10** | SLA policy configuration, response/resolution target deadlines, and breach alerts are not implemented | Major Phase 2 feature requiring Prisma schema design, migrations, and background breach workers | High — only basic timestamps and reopening windows exist in `v1.0.0` | Assign SLA engine module in Phase 2 team plan |
| **ISS-11** | Duplicate ticket `Attachment` records are not moved to the primary ticket on CR-1 merge | Explicitly deferred (`docs/CR-1-impact-estimate.md` Section 8.2 Assumption 1); `storageKey` paths include `ticketId` | Low — attachments remain viewable on the duplicate ticket record | Evaluate CR-1.1 scope in Phase 2 |
| **ISS-12** | No scheduled reconciliation job for orphaned `PROCESSING` attachments if Redis drops jobs; staging `SUPABASE_*` & `INBOUND_EMAIL_WEBHOOK_SECRETS` require manual Render sync | Sweeper architecture requires Phase 2 BullMQ repeatable job setup; production/staging secrets cannot be stored in Git | Low/Medium — missing Supabase config returns HTTP `503` cleanly; interrupted Redis jobs require manual intervention if Redis loses state | Add Phase 2 reconciliation worker & verify Render dashboard env provisioning |

---

## Additional Verification Required

1. **PostgreSQL Integration Test Run (`ISS-05`):** Execute full `backend` test suite (`npm test`, including the new `ticketMerge.test.ts` reopen-guard test) with PostgreSQL running (locally via `docker compose up -d postgres redis` or in GitHub Actions CI once the PR is opened).
2. **Staging/Production Live Demo Script Verification (`ISS-06`):** After deploying the `TicketDetail.tsx` fix to Render staging, run `npm run demo:video` end-to-end against `https://deskops-frontend-staging.onrender.com`.
3. **Worker Crash-Recovery Live Rehearsal:** Confirm live Redis/Docker execution of `docs/presentation/worker-stop-rehearsal.md` (documented procedure verified in code, blocked locally while Docker Desktop is stopped).
4. **Render Environment Secrets Check:** Confirm with deployment owner that `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `INBOUND_EMAIL_WEBHOOK_SECRETS` are configured in Render dashboard for environments requiring attachments and inbound email webhooks.

---

## Testing Summary

### Local Checks Executed on Branch `fix/phase1-known-issues`
- **Backend TypeScript Build (`Set-Location backend; npm run build`):** **PASS** (Exit code `0`, zero TypeScript errors).
- **Backend Standalone Unit Tests (`npx vitest run tests/ticketStateMachine.test.ts tests/docs.test.ts`):** **PASS** (`16/16` passed across `2` files).
- **Frontend ESLint (`Set-Location frontend; npm run lint`):** **PASS** (Exit code `0`, `0` errors, `0` warnings).
- **Frontend Production Build (`Set-Location frontend; npm run build`):** **PASS** (Exit code `0`, `103` modules built cleanly).
- **Frontend Stability E2E Suite (`npx playwright test tests/e2e/frontend-stability.spec.ts` against local `vite preview`):** **PASS** (`12/12` passed, including the newly added `TicketDetail` Socket.IO background sync race condition test).
- **Demo Config Validation Check (`PLAYWRIGHT_BASE_URL='invalid-url' node frontend/scripts/record-demo-video.mjs`):** **PASS** (Exits safely with code `1` and descriptive validation message before launching browser).

### Baseline CI Results (`origin/main`)
- GitHub Actions `DeskOps CI` Run `#47776196420` (`v1.0.0` / `175dd9f`): **PASS** (`Backend Build & Test`, `Frontend Build`, `Playwright End-to-End Tests`, `Docker Image Build`).
- GitHub Actions `DeskOps CI` Run `#47873386997` (`ac6549f` README update): **PASS**.

### Skipped / Blocked Checks Locally
- **Database-Dependent Backend Integration Suites (`api.test.ts`, `comment.test.ts`, `crossTenantIsolation.test.ts`, `ticketLifecycle.test.ts`, `ticketMerge.test.ts`):** Not executed locally because local PostgreSQL (`localhost:5433`) and Redis (`localhost:6379`) are offline (`Test-NetConnection` returned `False`). Full CI execution will run automatically upon opening the PR targeting `main`.
- **Full `npm run demo:video` Live Run Against Staging:** Blocked before final merge because staging frontend does not yet include the `TicketDetail.tsx` Socket.IO loading fix from this branch, and staging backend CORS rejects `http://localhost:4173`.

---

## Review Notes
- **Missing Original Phase 1 Review Notes File:** No formal Phase 1 review notes file existed in the repository; all investigated items were traced directly to existing documentation, PR histories (`#1`–`#11`), and code inspection.
- **Pending PR Status:** Fixes for `ISS-05`, `ISS-06`, and `ISS-07` are committed on `fix/phase1-known-issues` and remain **Pending** teammate review, GitHub Actions CI completion on the PR, and merge into `main`. Once merged, update `RELEASE_NOTES.md` with the final PR URL and `Merged` status.
