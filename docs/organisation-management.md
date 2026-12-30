# DeskOps Phase 1 – Organisation Management

## Overview

The Organisation Management module provides tenant profile management, human-readable unique business codes (`ORG-...`), linked operational entity counts, audit logging, and controlled organisation provisioning while leaving DeskOps authentication, JWT sessions, tenant middleware, and RBAC intact.

---

## 1. Organisation Data Model

Defined in `backend/prisma/schema.prisma`:

| Field | Type | Constraints / Default | Purpose |
|---|---|---|---|
| `id` | `String` (UUID) | `@id @default(uuid())` | Immutable internal primary key and foreign-key tenant identifier (`organisationId`). |
| `code` | `String` | `@unique`, auto-generated (`ORG-...`) | Human-readable unique business organisation identifier. |
| `name` | `String` | Required (2–120 chars) | Organisation display name (duplicate display names across distinct tenants are permitted). |
| `description` | `String?` | Optional (max 1000 chars) | Organisation profile summary. |
| `contactEmail` | `String?` | Optional, valid email (max 255) | Primary contact email (normalized to lowercase). |
| `contactPhone` | `String?` | Optional (7–30 chars) | Primary contact phone number. |
| `address` | `String?` | Optional (max 300 chars) | Headquarters or billing address. |
| `website` | `String?` | Optional `http://` or `https://` URL | Corporate website URL. |
| `timezone` | `String` | Required IANA timezone, default `"UTC"` | Operational timezone. |
| `createdAt` | `DateTime` | `@default(now())` | Creation timestamp. |
| `updatedAt` | `DateTime` | `@updatedAt` | Last profile update timestamp. |

### Existing Tenant Relationships (Preserved)

All existing tenant-scoped tables retain their `organisationId` foreign keys and composite `(id, organisationId)` constraints:
- `User` (`users`)
- `Property` (`properties`)
- `Unit` (`units`)
- `Ticket` (`tickets`)
- `Team` (`teams`)
- `TeamMember`, `TicketEvent`, `Comment`, `Attachment`, `TicketWatcher`, `InboundEmail`, `AuditLog`, `IdempotencyKey`, `ClientRule`, `UserInvitation`, `TechnicianSkill`, `TechnicianPropertyCoverage`.

---

## 2. Unique Organisation Code Generation

Implemented in `backend/src/services/organisation.service.ts`:
- `buildOrganisationCodeCandidate(name)` generates codes formatted as `ORG-<PREFIX>-<HEX>`, where `<PREFIX>` is up to 4 uppercase alphanumeric characters derived from `name` (fallback `ORG`) and `<HEX>` is 4 random uppercase hex characters (e.g., `ORG-ACME-4F9A`).
- `generateUniqueOrganisationCode(name)` checks PostgreSQL for collisions (expanding to 6 hex characters after 6 attempts).
- `provisionOrganisation(...)` additionally retries on Prisma `P2002` unique constraint errors on `code` for concurrency safety.
- Custom codes supplied during provisioning are validated against `^ORG-[A-Z0-9-]{3,32}$` and return HTTP `409` if already taken.
- At the database level, a PostgreSQL default (`'ORG-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 8))`) guarantees uniqueness even for direct Prisma/SQL inserts that omit `code`.

---

## 3. Controlled Organisation Provisioning & First Admin Onboarding

Because DeskOps Phase 1 does not expose a public unauthenticated organisation signup route or a platform-level `SUPER_ADMIN` role, new organisations are created exclusively through the controlled provisioning service (`provisionOrganisation` in `backend/src/services/organisation.service.ts`) and operational CLI (`backend/src/scripts/provision-organisation.ts`).

### Provisioning an Organisation + Initial `ORG_ADMIN`

Run from `backend/`:

```bash
npm run org:provision -- \
  --name "Northstar Facilities Group" \
  --description "Enterprise facilities operations" \
  --contact-email "contact@northstar.test" \
  --contact-phone "+1 (312) 555-0199" \
  --address "500 W Madison St, Chicago, IL" \
  --website "https://northstar.test" \
  --timezone "America/Chicago" \
  --property-name "Northstar HQ" \
  --property-address "500 W Madison St" \
  --unit-number "1200" \
  --admin-name "Nora Northstar" \
  --admin-email "admin@northstar.test" \
  --admin-password "StrongPassword123!"
```

### Onboarding Additional Users / Admins via Existing Invitations

To provision a single-use invitation token alongside the initial setup (compatible with `POST /api/v1/auth/register`):

```bash
npm run org:provision -- \
  --name "Northstar Facilities Group" \
  --property-name "Northstar HQ" \
  --property-address "500 W Madison St" \
  --unit-number "1200" \
  --admin-name "Nora Northstar" \
  --admin-email "admin@northstar.test" \
  --admin-password "StrongPassword123!" \
  --invite-email "ops-lead@northstar.test" \
  --invite-role "ORG_ADMIN"
```

All records (organisation, initial property/unit, initial `ORG_ADMIN` with `bcryptjs` hashed password, optional `UserInvitation`, and `AuditLog`) are created inside a single `prisma.$transaction`. The generated invitation token can be redeemed at `/#invite?token=<token>` via `POST /api/v1/auth/register` using the existing password policy and registration flow.

---

## 4. API Endpoints

All endpoints below require `requireAuth` and `tenantMiddleware`. Tenant identity is strictly derived from `req.tenantId` (`req.user.organisationId`). Any mismatched `organisationId` in request body, query parameters, or `x-organisation-id` header is rejected with `403 Forbidden`.

### `GET /api/v1/organisation`

- **Access:** Any authenticated member of the organisation (`RESIDENT`, `STAFF`, `TECHNICIAN`, `ORG_ADMIN`).
- **Response (`200 OK`):**

```json
{
  "status": "success",
  "data": {
    "organisation": {
      "id": "5b1f0c4a-3e4f-4d2c-9a1b-1234567890ab",
      "code": "ORG-ACME-4F9A",
      "name": "Acme Facilities Management",
      "description": "Multi-site commercial and residential facilities operations.",
      "contactEmail": "operations@acme.com",
      "contactPhone": "+1 (415) 555-0140",
      "address": "100 Market St, San Francisco, CA",
      "website": "https://acme-facilities.example.com",
      "timezone": "America/Los_Angeles",
      "createdAt": "2026-11-14T09:30:00.000Z",
      "updatedAt": "2026-12-26T12:00:00.000Z",
      "counts": {
        "users": 10,
        "properties": 5,
        "units": 40,
        "tickets": 25,
        "teams": 3
      }
    }
  }
}
```

### `PATCH /api/v1/organisation`

- **Access:** `ORG_ADMIN` only (`requireOrganisationAdmin`). `RESIDENT`, `STAFF`, and `TECHNICIAN` receive `403 Forbidden`.
- **Allowed fields:** `name`, `description`, `contactEmail`, `contactPhone`, `address`, `website`, `timezone`.
- **Immutable/rejected fields:** `id`, `code`, `organisationId`, and any unrecognized fields are rejected by strict Zod validation (`400 Validation failed`).
- **Successful request (`200 OK`):**

```json
{
  "name": "Acme Global Enterprise",
  "contactEmail": "desk@acme-global.com",
  "timezone": "Asia/Kolkata"
}
```

- **Validation error (`400 Bad Request`):**

```json
{
  "status": "error",
  "message": "Validation failed",
  "errors": [
    {
      "field": "timezone",
      "message": "Please provide a valid IANA timezone (e.g., UTC, Asia/Kolkata, America/New_York)"
    }
  ]
}
```

- **Forbidden (`403 Forbidden` for non-admin):**

```json
{
  "status": "error",
  "message": "Organisation administrator access required"
}
```

---

## 5. Audit Logging

- **Provisioning:** Records `action: "ORGANISATION_PROVISIONED"`, `entityType: "Organisation"`, `entityId: organisation.id`, `actorId`, and `newValues` (`code`, `name`, `timezone`, optional `initialAdminEmail`).
- **Profile Updates:** Records `action: "ORGANISATION_UPDATED"`, `entityType: "Organisation"`, `entityId: organisation.id`, `actorId: req.user.id`, and diffed `oldValues` / `newValues` for modified fields only.

---

## 6. Migration & Deployment Instructions

1. Validate schema:
   ```bash
   cd backend
   npx prisma validate
   ```
2. Apply the additive migration (`20261226120000_organisation_profile_and_code`) without resetting data:
   ```bash
   npx prisma migrate deploy
   npx prisma generate
   ```
   The migration adds `code` and profile columns, backfills deterministic unique `ORG-<PREFIX>-<HASH>` codes for all existing rows while preserving existing UUIDs, names, and foreign-key relationships, and then adds `NOT NULL` + `UNIQUE` constraints on `code`.
3. Optionally run idempotent seed:
   ```bash
   npm run seed
   ```

---

## 7. Running Tests

- **Backend integration & unit tests (`backend/`):**
  ```bash
  npx vitest run tests/organisation.test.ts
  npm test
  npm run build
  ```
- **Frontend build & Playwright E2E (`frontend/`):**
  ```bash
  npm run build
  npm run lint
  npx playwright test tests/e2e/organisation-management.spec.ts
  ```
