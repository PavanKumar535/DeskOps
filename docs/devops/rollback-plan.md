# DeskOps – Rollback & Incident Recovery Plan

**Target Release:** `v2.0.0` (rollback baseline: `v1.0.0` at `175dd9f`)  
**Applies To:** Render Web Service (backend), Render Static Site (frontend), PostgreSQL, Redis/BullMQ workers.

---

## 1. Rollback Decision Triggers

Initiate rollback if any of the following occur after deployment:
1. `GET /health` or `GET /ready` fails continuously for > 5 minutes.
2. `GET /health/worker` reports Redis disconnected when `workerModeEnabled` is `true` for > 5 minutes.
3. Authentication, tenant isolation, or FR-1.08 store-scoping regressions are observed.
4. Spike in HTTP 5xx errors (> 1% sustained) or sustained p95 latency regression beyond SLA.
5. Unintended duplicate or incorrect SLA escalations firing in production.

---

## 2. Application Rollback (Render)

1. Open Render Dashboard → select production backend and frontend services.
2. Navigate to **Events** / **Deploys** and select the last healthy deploy (`v1.0.0` / `175dd9f` or prior good SHA).
3. Click **Rollback to this deploy** (rebuilds/redeploys prior commit without deleting database data).
4. **Compatibility note:** The DevOps hardening changes on `chore/devops-v2-release-readiness` (`health.routes.ts` generic DB error message, `errorHandler.ts` prod 500 message, `app.ts` strict wildcard CORS check, `render.yaml` static security headers) are backward-compatible and require no database revert.
5. **Verify:** `/health` `200`, `/ready` `200`, `/health/worker` `200`, frontend loads and authenticates cleanly.

### Git Tag Handling
- **Never** force-push or overwrite a published release tag. Leave any defective tag intact and publish a forward patch release (`v2.0.1`).

---

## 3. Database Migration Safety & Rollback Strategy

All **12** migrations in `backend/prisma/migrations/` (including the 6 added since `v1.0.0`) are **additive** with zero destructive `DROP TABLE`, `TRUNCATE`, or `DELETE FROM` statements.

- Rolling back application code to `v1.0.0` works **without** dropping columns or reverting schema.
- If a migration fails during deploy: do **not** run `prisma migrate reset` or `DROP TABLE`. Inspect `npx prisma migrate status`, restore from pre-deploy snapshot only if approved, and resolve failed state with `npx prisma migrate resolve --rolled-back <migration_name>` only after confirming schema state.

---

## 4. Redis / BullMQ Worker Rollback & Queue Safety

- If duplicate or runaway SLA jobs are suspected:
  1. Pause the `ticket-sla` queue via Redis/BullMQ script (never run `FLUSHALL` on shared Redis).
  2. Confirm ticket SLA state in PostgreSQL (`slaEscalatedAt`, `slaWarningSentAt`, `slaVersion`) — atomic conditional updates prevent duplicates.
  3. Remove only confirmed invalid job IDs, deploy fix, and resume queue.
- Dead-letter / failed job replay: inspect via BullMQ `getFailed()` in an isolated script, confirm ticket is still eligible (`status NOT IN (RESOLVED, CLOSED, ON_HOLD)`), and call `job.retry()`.

---

## 5. Secret Rotation Procedure

1. **`JWT_SECRET`:** Generate >= 32-byte random secret, update in Render, redeploy (invalidates active sessions).
2. **`INBOUND_EMAIL_WEBHOOK_SECRETS`:** Rotate per-org JSON map in sync with upstream email provider.
3. **DB / Redis / Supabase keys:** Rotate in provider console, update Render env vars, redeploy, verify `/ready` and `/health/worker`.

---

## 6. Post-Rollback Verification Checklist

- [ ] `GET /health` returns `200 OK`
- [ ] `GET /ready` returns `200 OK`
- [ ] `GET /health/worker` returns `200 OK` with expected Redis & worker status
- [ ] Frontend opens over HTTPS
- [ ] Login, logout, organisation read, and ticket listing work
- [ ] Cross-tenant access returns `404` / `403`
- [ ] Incident summary recorded and communicated to team and mentor
