# DeskOps v2.0.0 – Release Checklist

**Target Version:** `v2.0.0`  
**Target Main Commit (current CI-green baseline):** `f2f4f6e` (`Merge pull request #22 from PavanKumar535/feature/sla-pause-resume`)  
**CI Run Verified:** `53144599637` (`SUCCESS` — 4/4 jobs)  
**Submission Deadline:** 7 January 2027, 11:59 PM IST  
**Tag Status:** **NOT YET TAGGED / PUSHED** (held pending remaining gates below)

---

## 1. Release Gate Checklist

### Code, CI, Performance & Security
- [x] Latest `main` (`f2f4f6e`) inspected and verified (`origin/main` synced locally).
- [x] GitHub Actions CI green on `f2f4f6e` (Frontend Build, Backend Build & Test, Docker Image Build, Playwright E2E).
- [x] Local Docker Compose PostgreSQL 16 + Redis 7 + Backend + Frontend running and healthy.
- [x] `prisma validate`, `prisma generate`, and `prisma migrate deploy` (`13/13` migrations up to date).
- [x] `backend npm run build`, `frontend npm run build`, and `frontend npm run lint` passed.
- [x] Complete backend suite passed locally against Docker PostgreSQL + Redis (**18/18 files, 205/205 tests**).
- [x] Live BullMQ worker `SIGKILL` recovery test passed (`verify-worker-recovery.mjs`, `REC_EXIT=0`).
- [x] **k6 NFR-05 Latency Thresholds PASSED (`K6_PHASE2_EXIT=0`):** 50 VUs, 90s, `14,541` reqs, `161.07 req/s`, `0.00%` error rate, `/tickets` P95 `281.32ms`, `/tickets/:id` P95 `260.27ms`, `/organisation` P95 `212.29ms`, overall P95 `255.95ms`.
- [x] OWASP ZAP passive baseline scans passed (`0` High/Fail on both backend and frontend).
- [x] Safe DevOps security hardening applied (`/health/db` sanitization, `errorHandler.ts` prod 500 sanitization, `CORS_ORIGIN` wildcard fix, `render.yaml` frontend headers).
- [x] **Dependency Advisories Triaged:** Non-breaking `npm audit fix --omit=dev` resolved `cross-spawn` (`7.0.6 -> 7.1.2`) and `ws` (`8.23.1`/`8.21.3 -> 8.23.4`). Frontend production audit: `0` vulnerabilities. Backend production audit: `0` critical, `2` high (`mysql2 <=3.24.6` via `prisma@7.10.1` CLI — non-exploitable on PostgreSQL; requires breaking `prisma@8.0.2` upgrade, tracked post-v2.0.0).
- [ ] **Phase 2 Client Rule (`FR-2.08`):** Confirm actual Phase 2 rule from LogicVeda Team Workspace (`"Your client"`) and add dedicated automated test.
- [ ] **GitHub PR & CI:** Authenticate `gh auth login`, push `chore/devops-v2-release-readiness`, open PR into `main`, and verify CI passes.

### Phase 2 Requirements Readiness (`docs/technical-design.md` Section 4)
- [x] `FR-2.01` (partial): Business-hours calendar, holidays, shutdown windows (`businessHours.service.ts`, PR `#21`).
- [x] `FR-2.02`: SLA clock pause/resume on `ON_HOLD` (PR `#22`).
- [x] `FR-2.03`: BullMQ delayed 75% warning & 100% escalation jobs with versioned rescheduling (PRs `#15`, `#18`).
- [x] `FR-2.04`: JSON routing rules engine & storage (`RoutingRule` model, `/api/v1/routing-rules`, `RoutingRules.tsx`).
- [x] `FR-2.05`: Routing rule dry-run tester UI/API (`/api/v1/routing-rules/dry-run`, `RoutingRules.tsx`).
- [x] `FR-2.06`: Round-robin and least-loaded team auto-assignment (PR `#19`).
- [x] `FR-2.07`: Satisfaction survey with signed single-use token (`SatisfactionSurvey` model, `/api/v1/surveys/:token`, `SatisfactionSurvey.tsx`).
- [ ] `FR-2.08`: Phase 2 Team Workspace client-specific rule (blocked: Team Workspace access unavailable).
- [x] `CR-2`: Urgent tickets raised 22:00–07:00 page on-call technician (`OnCallPage` model, `oncall.service.ts`, BullMQ worker idempotency, `RoutingRules.tsx` log); non-urgent wait for business hours.

### Documentation & API
- [x] `RELEASE_NOTES.md`, `CHANGELOG.md`, and all `docs/devops/*.md` reports updated with genuine before/after evidence.
- [x] Updated `backend/src/docs/openapi.json` and `docs.routes.ts` to version `2.0.0` and documented `GET /api/v1/tickets` cursor pagination parameters & response schemas (`docs.test.ts` `3/3` passed).

---

## 2. Database Migration Checklist

All **13** migrations under `backend/prisma/migrations/` are **additive** with zero destructive `DROP TABLE`, `TRUNCATE`, or `DELETE FROM` statements. All 13 are applied cleanly on local Docker PostgreSQL (`deskops-postgres`).

New migrations since `v1.0.0`:
1. `20261218104707_add_holidays_and_shutdown_windows`
2. `20261220120000_ticket_sla_tracking`
3. `20261223120000_add_property_business_hours`
4. `20261223120000_team_auto_assignment`
5. `20261223160000_restore_user_invitation_revocation_index`
6. `20261226120000_organisation_profile_and_code`
7. `20270102150000_ticket_list_pagination_indexes` *(composite cursor pagination indexes)*

---

## 3. Environment Configuration Checklist (Production)

- Backend: `NODE_ENV=production`, `PORT`, `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET` (>= 32 bytes), explicit `CORS_ORIGIN`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_BUCKET`, `INBOUND_EMAIL_WEBHOOK_SECRETS`, `SEED_STAGING_DATA` unset/`false`, optional `DB_POOL_MAX` (default `25`).
- Frontend: `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ENABLE_TEST_LOGINS` unset/`false`.

---

## 4. Tagging Procedure (Execute Only After All Gates Clear)

```bash
git checkout main
git pull origin main
git tag -l v2.0.0
git tag -a v2.0.0 -m "Release v2.0.0: DeskOps Service Desk Platform"
git show v2.0.0 --stat
git push origin v2.0.0
```
