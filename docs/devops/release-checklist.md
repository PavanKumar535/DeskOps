# DeskOps v2.0.0 – Release Checklist

**Target Version:** `v2.0.0`  
**Target Main Commit (current CI-green baseline):** `f2f4f6e` (`Merge pull request #22 from PavanKumar535/feature/sla-pause-resume`)  
**CI Run Verified:** `53144599637` (`SUCCESS` — 4/4 jobs)  
**Submission Deadline:** 7 January 2027, 11:59 PM IST  
**Tag Status:** **NOT YET TAGGED / PUSHED** (held pending mandatory release gates below)

---

## 1. Release Gate Checklist

### Code, CI & Testing
- [x] Latest `main` (`f2f4f6e`) inspected and verified (`origin/main` synced locally).
- [x] GitHub Actions CI green on `f2f4f6e` (Frontend Build, Backend Build & Test, Docker Image Build, Playwright E2E).
- [x] Local Docker Compose PostgreSQL 16 + Redis 7 + Backend + Frontend running and healthy.
- [x] `prisma validate`, `prisma generate`, and `prisma migrate deploy` (`12/12` migrations) passed cleanly.
- [x] `backend npm run build`, `frontend npm run build`, and `frontend npm run lint` passed.
- [x] Full backend suite passed locally against Docker PostgreSQL + Redis (**16/16 files, 190/190 tests**).
- [x] Live BullMQ worker `SIGKILL` recovery test passed (`verify-worker-recovery.mjs`, `active: 1` + isolated worker runs).
- [x] OWASP ZAP passive baseline scans passed (`0` High/Fail on both backend and frontend).
- [x] Safe DevOps security hardening applied (`/health/db` sanitization, `errorHandler.ts` prod 500 sanitization, `CORS_ORIGIN` wildcard fix, `render.yaml` frontend headers).
- [ ] **k6 NFR-05 Latency Thresholds:** `GET /api/v1/tickets` is unpaginated (`441 KB` / `368` rows), causing `p(95) = 2.50s` at 50 VUs (`K6_EXIT=99`). Add cursor pagination (`NFR-04`) and re-run `k6`.
- [ ] **Dependency Advisories:** Run `npm audit fix` for `cross-spawn` (critical) and `ws` (high) in `backend/` and `frontend/`, verify CI passes.
- [ ] **Phase 2 Client Rule (`FR-2.08`):** Confirm actual Phase 2 rule from LogicVeda Team Workspace (`"Your client"`) and add dedicated automated test.
- [ ] **GitHub PR & CI:** Authenticate `gh auth login`, push `chore/devops-v2-release-readiness`, open PR into `main`, and verify CI passes.

### Phase 2 Requirements Readiness (`docs/technical-design.md` Section 4)
- [x] `FR-2.01` (partial): Business-hours calendar, holidays, shutdown windows (`businessHours.service.ts`, PR `#21`).
- [x] `FR-2.02`: SLA clock pause/resume on `ON_HOLD` (PR `#22`).
- [x] `FR-2.03`: BullMQ delayed 75% warning & 100% escalation jobs with versioned rescheduling (PRs `#15`, `#18`).
- [ ] `FR-2.04`: JSON routing rules engine & storage.
- [ ] `FR-2.05`: Routing rule dry-run tester UI/API.
- [x] `FR-2.06`: Round-robin and least-loaded team auto-assignment (PR `#19`).
- [ ] `FR-2.07`: Satisfaction survey with signed single-use token.
- [ ] `FR-2.08`: Phase 2 Team Workspace client-specific rule.
- [ ] `CR-2`: Urgent tickets raised 22:00–07:00 page on-call technician; non-urgent wait for business hours.

### Documentation
- [x] `RELEASE_NOTES.md`, `CHANGELOG.md`, and all `docs/devops/*.md` reports updated with genuine execution evidence.
- [ ] Update `backend/src/docs/openapi.json` version from `1.0.0` to `2.0.0` prior to final release.

---

## 2. Database Migration Checklist

All **12** migrations under `backend/prisma/migrations/` were inspected for destructive SQL (`DROP TABLE`, `TRUNCATE`, `DELETE FROM`): **none found**. All 12 are applied cleanly on local Docker PostgreSQL (`deskops-postgres`).

New migrations since `v1.0.0`:
1. `20261218104707_add_holidays_and_shutdown_windows`
2. `20261220120000_ticket_sla_tracking`
3. `20261223120000_add_property_business_hours`
4. `20261223120000_team_auto_assignment`
5. `20261223160000_restore_user_invitation_revocation_index`
6. `20261226120000_organisation_profile_and_code`

Pre-deploy steps:
- [ ] Back up target PostgreSQL database before running `prisma migrate deploy`.
- [ ] Run `npx prisma migrate status` against target database.
- [ ] Run `npx prisma migrate deploy` (never `migrate reset` or `db push --force-reset`).

---

## 3. Environment Configuration Checklist (Production)

- Backend: `NODE_ENV=production`, `PORT`, `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET` (>= 32 bytes), explicit `CORS_ORIGIN`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_BUCKET`, `INBOUND_EMAIL_WEBHOOK_SECRETS`, `SEED_STAGING_DATA` unset/`false`.
- Frontend: `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ENABLE_TEST_LOGINS` unset/`false`.

---

## 4. Tagging Procedure (Execute Only After All Gates Clear)

```bash
git checkout main
git pull origin main
git tag -l v2.0.0
git tag -a v2.0.0 -m "Release v2.0.0: DeskOps Service Desk Platform with SLA Engine, Business Hours Calendar, Team Auto-Assignment, and Organisation Management"
git show v2.0.0 --stat
git push origin v2.0.0
```
