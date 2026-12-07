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
