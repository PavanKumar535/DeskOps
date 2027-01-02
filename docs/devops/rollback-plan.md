# DeskOps – Rollback & Incident Recovery Plan

**Target Release:** `v2.0.0` (rollback baseline: `v1.0.0` at `175dd9f`)  
**Applies To:** Render Web Service (backend), Render Static Site (frontend), PostgreSQL, Redis/BullMQ workers.

---

## 1. Rollback Decision Triggers

Initiate rollback if any of the following occur after deployment:
1. `GET /health` or `GET /ready` fails continuously for > 5 minutes.
2. `GET /health/worker` reports Redis disconnected when `workerModeEnabled` is `true` for > 5 minutes.
3. Authentication, tenant isolation, or FR-1.08 store-scoping regressions are observed.
4. Spike in HTTP 5xx errors (> 1% sustained) or p95 latency far above 300ms SLA.
5. Unintended duplicate or incorrect SLA escalations firing in production.

---

## 2. Application Rollback (Render)

### Backend & Frontend
1. Open Render Dashboard → select `deskops-backend` (production) and `deskops-frontend` (production).
2. Navigate to **Events** / **Deploys**.
3. Locate the last known healthy deploy (`v1.0.0` / `175dd9f` or prior good SHA).
4. Click **Rollback to this deploy** (Render rebuilds/redeploys the previous commit cleanly without deleting database data).
5. **Verify:**
   - `GET /health` → `200 OK`
   - `GET /ready` → `200 OK`
   - `GET /health/worker` → `200 OK`
   - Frontend loads without console errors and can authenticate.

### Git Tag Handling
- **Never** force-push or overwrite `v2.0.0` after it has been published.
- If a bad release was tagged, leave `v2.0.0` intact, note the regression in `RELEASE_NOTES.md`, and publish a forward patch tag (`v2.0.1`) once fixed.

---

## 3. Database Migration Safety & Rollback Strategy

All migrations added between `v1.0.0` and `v2.0.0` are **additive** (new tables/columns/indexes, no dropped production tables or deleted rows).

- **Preferred Approach (Expand/Contract):** Because new columns (`slaStartedAt`, `slaDeadline`, `teamId`, `Organisation.code`, etc.) are additive or defaulted, rolling back application code to `v1.0.0` works **without** dropping columns or reverting the database schema.
- **If a Migration Itself Fails During Deploy:**
  1. Do **not** run `prisma migrate reset` or `DROP TABLE` in production.
  2. Inspect `_prisma_migrations` status via `npx prisma migrate status`.
  3. Restore from the pre-deployment PostgreSQL snapshot only if data corruption is confirmed and approved by the team lead/mentor.
  4. Resolve failed migration state using `npx prisma migrate resolve --rolled-back <migration_name>` only after confirming the schema state.

---

## 4. Redis / BullMQ Worker Rollback & Queue Safety

- If duplicate or runaway SLA jobs are suspected:
  1. Pause the `ticket-sla` queue via Redis/BullMQ script (stops workers from picking up new jobs without deleting delayed jobs).
  2. Verify ticket states in PostgreSQL (`slaEscalatedAt`, `slaWarningSentAt`, `slaVersion`) — atomic guards prevent duplicate DB writes.
  3. Remove only confirmed invalid job IDs (do **not** run `FLUSHALL` on shared Redis!).
  4. Resume the queue after deploying the fix.
- Replaying a failed job: inspect failed jobs via BullMQ `getFailed()` in an isolated operational script, confirm ticket eligibility (`status NOT IN (RESOLVED, CLOSED, ON_HOLD)`), and retry individually with `job.retry()`.

---

## 5. Secret Rotation Procedure

1. **JWT Secret (`JWT_SECRET`):** Generate a new >= 32-byte random secret, update in Render Environment Variables, and trigger redeploy (existing sessions will require re-login).
2. **Webhook Secrets (`INBOUND_EMAIL_WEBHOOK_SECRETS`):** Rotate per-organisation keys in the JSON secret map and update the upstream email provider simultaneously.
3. **Database / Redis / Supabase Credentials:** Rotate in the provider console, update Render environment variables, redeploy backend (and frontend if `VITE_SUPABASE_ANON_KEY` changed), and verify `/ready` and `/health/worker`.

---

## 6. Post-Rollback Verification Checklist

- [ ] `GET /health` returns `200 OK`
- [ ] `GET /ready` returns `200 OK`
- [ ] `GET /health/worker` returns `200 OK` with expected Redis & worker status
- [ ] Frontend opens over HTTPS
- [ ] Login, logout, organisation read, and ticket listing work
- [ ] Cross-tenant check returns `404` / `403`
- [ ] Incident summary recorded and communicated to team and mentor
