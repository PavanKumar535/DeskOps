# DeskOps Deployment Configuration

## Backend

Set `DATABASE_URL`, `JWT_SECRET`, and `CORS_ORIGIN` for every backend deployment.
`REDIS_URL` is required for image thumbnail jobs. The backend starts both the
BullMQ producer and worker, so point it at a reachable Redis-compatible Render
Key Value service or the Redis service in Docker Compose.

Attachment upload and preview require `SUPABASE_URL`, `SUPABASE_SECRET_KEY`,
and `SUPABASE_BUCKET`. The secret key belongs only on the backend. The bucket
name is returned with signed upload details so the frontend uses the same
bucket configured by the backend.

## Frontend

Set `VITE_API_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY` at build
time. The Supabase anon key is public client configuration; never place the
server secret key in a `VITE_` variable.

## Inbound email webhook

Configure `INBOUND_EMAIL_WEBHOOK_SECRETS` as a JSON object mapping each trusted
organisation UUID to a unique high-entropy webhook secret, for example:

```json
{"00000000-0000-0000-0000-000000000000":"replace-with-a-unique-secret"}
```

The webhook payload's `organisationId` is accepted only when its corresponding
secret is supplied in `x-webhook-secret`. Do not reuse a credential across
organisations. Store real values in the deployment secret manager, not in Git.

## Schema update

Apply the additive `20261205120000_user_token_version` migration before
deploying the backend. It adds a defaulted integer column and does not rewrite
or delete existing user records. Logout increments that version, invalidating
previous JWTs for the user across HTTP and Socket.IO.

Apply the additive `20261220120000_ticket_sla_tracking` migration (`npm run db:migrate:deploy` in `render.yaml`) before running the SLA BullMQ delayed-job worker.

## SLA Delayed Jobs & Worker Health

When `REDIS_URL` is configured (automatically wired in `render.yaml` from `deskops-redis-staging` and in `docker-compose.yml` from `redis`), the backend starts both the thumbnail BullMQ worker and the SLA delayed-job worker (`ticket-sla` queue).

Optional priority duration overrides (in minutes):
- `SLA_URGENT_MINUTES` (default `240`)
- `SLA_HIGH_MINUTES` (default `480`)
- `SLA_MEDIUM_MINUTES` (default `1440`)
- `SLA_LOW_MINUTES` (default `4320`)

Verify worker and Redis readiness via `GET /health/worker` (in addition to `/health`, `/ready`, and `/health/db`).

## Staging Test Logins (All 4 Roles)

Sample accounts for **Acme Facilities Management** and **Apex Property Holdings** are provisioned idempotently in staging when `SEED_STAGING_DATA=true` is set (configured on `deskops-backend-staging` in `render.yaml` via `npm run seed:staging`), or manually via `npm run seed` in `backend/`. Non-staging deployments leave `SEED_STAGING_DATA` unset so demo accounts are never auto-seeded. Additional accounts can also be created per organisation via `ORG_ADMIN` invitations (`POST /api/v1/auth/invitations` -> `POST /api/v1/auth/register`).

When `VITE_ENABLE_TEST_LOGINS=true` is set on the staging frontend (`render.yaml`), the sign-in card exposes a collapsible **Test logins by role** quick-fill panel for all 4 roles (`ORG_ADMIN`, `STAFF`, `TECHNICIAN`, `RESIDENT`) and the secondary cross-tenant `ORG_ADMIN`. Leave `VITE_ENABLE_TEST_LOGINS` unset/`false` in production builds.

Seeded email identities for **Acme Facilities Management**:
- `RESIDENT`: `resident@acme.com`
- `STAFF` (Store Manager): `manager@acme.com`
- `TECHNICIAN`: `tech@acme.com`
- `ORG_ADMIN`: `admin@acme.com`

Seeded secondary tenant (**Apex Property Holdings**) for cross-tenant verification:
- `admin@apex.com`, `manager@apex.com`, `tech@apex.com`, `resident@apex.com`

Never commit staging passwords or credentials to Git; distribute staging test credentials securely outside the repository and rotate them after staging verification.

