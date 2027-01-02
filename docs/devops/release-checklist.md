# DeskOps v2.0.0 – Release Checklist

**Target Version:** `v2.0.0`  
**Target Main Commit (current CI-green baseline):** `f2f4f6e` (`Merge pull request #22 from PavanKumar535/feature/sla-pause-resume`)  
**CI Run Verified:** `53144599637` (`SUCCESS` — 4/4 jobs)  
**Submission Deadline:** 7 January 2027, 11:59 PM IST  
**Tag Status:** **NOT YET TAGGED / PUSHED** (held pending blocker resolution & PR merge of release docs)

---

## 1. Release Gate Checklist

### Code, CI & Testing
- [x] Latest `main` (`f2f4f6e`) inspected and verified (`origin/main` synced locally).
- [x] GitHub Actions CI green on `f2f4f6e` (Frontend Build, Backend Build & Test, Docker Image Build, Playwright E2E).
- [x] `prisma validate` passes (`Exit Code 0`).
- [x] `backend` `npm run db:generate` and `npm run build` pass (`Exit Code 0`).
- [x] `frontend` `npm run build` and `npm run lint` pass (`Exit Code 0`).
- [x] Dedicated client rule test `backend/tests/coppergateStoreAccessRule.test.ts` (FR-1.08) created and passing (`12/12`).
- [x] Local unit regression suite passing (`79/79` across 6 files).
- [ ] Phase 2 client rule (`FR-2.08`) confirmed in LogicVeda Team Workspace (`"Your client"`).
- [ ] Live Redis/BullMQ worker SIGKILL recovery script executed (`backend/scripts/verify-worker-recovery.mjs`).
- [ ] Full 50-VU k6 load test executed against DB-backed environment (`docs/devops/k6/deskops-load-test.js`).
- [ ] OWASP ZAP automated baseline scan executed and high/critical dependency advisories triaged.

### Phase 2 Requirements Readiness (`docs/technical-design.md` Section 4)
- [x] `FR-2.01` (partial): Business-hours calendar, holidays, shutdown windows (`businessHours.service.ts`, PR `#21`). Note: configurable per-category/priority first-response vs resolution policy table not yet implemented.
- [x] `FR-2.02`: SLA clock pause/resume on `ON_HOLD` (PR `#22`).
- [x] `FR-2.03`: BullMQ delayed 75% warning & 100% escalation jobs with versioned rescheduling (PRs `#15`, `#18`).
- [ ] `FR-2.04`: JSON routing rules engine & storage.
- [ ] `FR-2.05`: Routing rule dry-run tester UI/API.
- [x] `FR-2.06`: Round-robin and least-loaded team auto-assignment (PR `#19`).
- [ ] `FR-2.07`: Satisfaction survey with signed single-use token.
- [ ] `FR-2.08`: Phase 2 Team Workspace client-specific rule.
- [ ] `CR-2`: Urgent tickets raised 22:00–07:00 page on-call technician; non-urgent wait for business hours.

### Documentation
- [x] `RELEASE_NOTES.md` updated for `v2.0.0`.
- [x] `CHANGELOG.md` created.
- [x] `docs/devops/testing-report.md` created.
- [x] `docs/devops/worker-recovery-report.md` created.
- [x] `docs/devops/k6-performance-report.md` created.
- [x] `docs/devops/zap-security-report.md` created.
- [x] `docs/devops/deployment-report.md` created.
- [x] `docs/devops/rollback-plan.md` created.
- [ ] Merge `chore/devops-v2-release-readiness` PR into `main` (never push directly to protected `main`).
- [ ] Update `backend/src/docs/openapi.json` version from `1.0.0` to `2.0.0` prior to final release.

---

## 2. Database Migration Checklist

All 13 migrations under `backend/prisma/migrations/` were inspected for destructive SQL (`DROP TABLE`, `TRUNCATE`, `DELETE FROM`): **none found** (only expected `DROP CONSTRAINT` and `DROP INDEX` replacements).

New migrations since `v1.0.0`:
1. `20261220120000_ticket_sla_tracking` — adds SLA columns & index on `Ticket`.
2. `20261223120000_team_auto_assignment` — adds `Team`, `TeamMember`, `AssignmentStrategy`, `Ticket.teamId`, `User.isAvailable`.
3. `20261218104707_add_holidays_and_shutdown_windows` — adds `Holiday` and `ShutdownWindow` tables (restores `UserInvitation` index in `20261223160000`).
4. `20261223120000_add_property_business_hours` — adds `timezone`, `businessStartMinute`, `businessEndMinute`, `workingDays` to `Property`.
5. `20261223160000_restore_user_invitation_revocation_index` — restores index on `UserInvitation`.
6. `20261226120000_organisation_profile_and_code` — adds unique `code` (backfilled safely) & profile fields to `Organisation`.

Pre-deploy steps:
- [ ] Back up production PostgreSQL database before running `prisma migrate deploy`.
- [ ] Run `npx prisma migrate status` against target database.
- [ ] Run `npx prisma migrate deploy` (never `migrate reset` or `db push --force-reset`).

---

## 3. Environment Configuration Checklist (Production)

### Backend
- [ ] `NODE_ENV=production`
- [ ] `PORT` (provided by Render)
- [ ] `DATABASE_URL` (reachable PostgreSQL 16+ instance)
- [ ] `REDIS_URL` (reachable Redis / Render Key Value — required for SLA & thumbnail workers and distributed rate limiting)
- [ ] `JWT_SECRET` (unique high-entropy secret, >= 32 bytes)
- [ ] `CORS_ORIGIN` (explicit production frontend origin — **do not omit**; omitting falls back to `*` with `credentials: true`)
- [ ] `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_BUCKET`
- [ ] `INBOUND_EMAIL_WEBHOOK_SECRETS` (per-org JSON map of unique secrets)
- [ ] `SEED_STAGING_DATA` **unset / `false`** in production
- [ ] Optional overrides: `SLA_URGENT_MINUTES`, `SLA_HIGH_MINUTES`, `SLA_MEDIUM_MINUTES`, `SLA_LOW_MINUTES`, `TICKET_REOPEN_WINDOW_DAYS`

### Frontend
- [ ] `VITE_API_URL` (production backend HTTPS URL)
- [ ] `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (never place secret key in `VITE_*`)
- [ ] `VITE_ENABLE_TEST_LOGINS` **unset / `false`** in production

---

## 4. Tagging Procedure (Execute Only After Gates Clear)

```bash
# Confirm clean main branch with passing CI
git checkout main
git pull origin main

# Confirm tag does not already exist
git tag -l v2.0.0

# Create annotated tag pointing to approved main commit
git tag -a v2.0.0 -m "Release v2.0.0: DeskOps Service Desk Platform with SLA Engine, Business Hours Calendar, Team Auto-Assignment, and Organisation Management"

# Verify and push (never force-push or overwrite existing tags)
git show v2.0.0 --stat
git push origin v2.0.0
```
