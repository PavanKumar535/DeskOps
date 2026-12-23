# DeskOps – Team Round-Robin & Least-Loaded Auto-Assignment

**Author:** Engineer D (Platform / Delivery)  
**Date:** 23 December 2026  
**Scope:** Phase 2 Team-Scoped Automatic Ticket Assignment (`ROUND_ROBIN`, `LEAST_LOADED`, `MANUAL`)

---

## 1. Overview

DeskOps supports team-scoped ticket assignment with three strategies (`AssignmentStrategy`):

1. **`MANUAL`** — Assigns a ticket directly to a specified `technicianId` (preserving existing manual assignment behavior). When the ticket or request specifies a `teamId`, the technician must be an active member of that team.
2. **`ROUND_ROBIN`** — Fairly rotates ticket assignments across eligible, active, and available technicians within the selected team without resetting unnecessarily when membership changes.
3. **`LEAST_LOADED`** — Assigns the ticket to the eligible technician in the selected team with the lowest active ticket workload, using a deterministic tie-breaking rule.

---

## 2. Database Schema & Additive Migration

Migration `20261223120000_team_auto_assignment` adds:

- Enum `AssignmentStrategy`: `MANUAL`, `ROUND_ROBIN`, `LEAST_LOADED`.
- `User` availability flags:
  - `isActive` (`BOOLEAN NOT NULL DEFAULT true`)
  - `isAvailable` (`BOOLEAN NOT NULL DEFAULT true`)
- `Team` model (composite key `(id, organisationId)` and unique `(organisationId, name)`):
  - `isActive` (`BOOLEAN NOT NULL DEFAULT true`)
  - `defaultStrategy` (`AssignmentStrategy NOT NULL DEFAULT 'ROUND_ROBIN'`)
  - `lastAssignedTechnicianId` (`TEXT`, nullable): Tracks the last technician assigned via round-robin.
- `TeamMember` model (composite key `(id, organisationId)` and unique `(teamId, technicianId)`):
  - Composite tenant-scoped foreign keys to `Team(id, organisationId)` and `User(id, organisationId)`.
  - `isActive` (`BOOLEAN NOT NULL DEFAULT true`).
- `Ticket.teamId` (`TEXT`, nullable) with composite foreign key `(teamId, organisationId) -> Team(id, organisationId)` and index `Ticket_organisationId_teamId_idx`.

---

## 3. Eligibility & Isolation Rules

A technician is eligible for team assignment **only if all of the following hold**:

1. Same `organisationId` as the ticket and authenticated actor (enforced via tenant middleware and composite foreign keys).
2. `User.role === TECHNICIAN`.
3. `User.isActive === true` and `User.isAvailable === true`.
4. `Team.isActive === true` and `TeamMember.isActive === true` for the selected `teamId`.
5. For `POST /api/v1/tickets/:id/assign` reassignment on an already-assigned ticket, the currently assigned technician is excluded so automatic reassignment moves the ticket to another team member.

Cross-team and cross-tenant protections:
- If `ticket.teamId` is already set and the request passes a different `teamId`, the API rejects with `400 Bad Request`.
- Cross-tenant `teamId` or `technicianId` references return `404 Not Found` (`"Team not found in this organisation"` / `"Technician not found in this organisation"`).
- Store Managers (`STAFF`) remain scoped to their own store (`FR-1.08`).
- If a team has zero eligible active and available technicians, the API returns `409 Conflict` (`"No eligible active and available technicians found in the selected team"`).

---

## 4. Round-Robin Behavior

1. Eligible team members are ordered deterministically by `(TeamMember.createdAt ASC, TeamMember.technicianId ASC)`.
2. Inside the database transaction, `Team` is locked with `SELECT ... FOR UPDATE`.
3. If `lastAssignedTechnicianId` is `null`, the first eligible technician is selected.
4. If `lastAssignedTechnicianId` is currently eligible, the next eligible technician in cyclic order `(index + 1) % candidates.length` is selected.
5. **Continuity when a technician becomes inactive/unavailable:** If `lastAssignedTechnicianId` is no longer eligible, `selectRoundRobinCandidate` looks up that member's `(createdAt, technicianId)` order and picks the next eligible technician after them (wrapping around only if they were last), rather than resetting to the start of the list.
6. `Team.lastAssignedTechnicianId` is updated atomically inside the same transaction.

---

## 5. Least-Loaded Workload Calculation & Tie-Breaking

### Workload Calculation

Each eligible technician's active workload is computed via `prisma.ticket.groupBy` inside the locked transaction:

- Scoped to `organisationId` and eligible `assignedToId`s in the team.
- **Counts all active tickets** assigned to the technician (including `NEW`, `TRIAGED`, `ASSIGNED`, `IN_PROGRESS`, `ON_HOLD`, and legacy `REOPENED` if assigned).
- **Excludes `RESOLVED` and `CLOSED` tickets** (`status NOT IN ('RESOLVED', 'CLOSED')`).
- **Excludes merged duplicate tickets** (`mergedIntoId IS NULL`).

### Deterministic Tie-Breaking Rule

When two or more eligible technicians have the same lowest active ticket count, `selectLeastLoadedCandidate` breaks ties deterministically in strict order:

1. **Lowest active ticket count** (`activeTicketCount ASC`)
2. **Earliest team membership timestamp** (`TeamMember.createdAt ASC`)
3. **Technician ID ascending** (`technicianId.localeCompare(...)`, UUID ascending)

---

## 6. Concurrency Protection

- **Team Row Lock (`SELECT ... FOR UPDATE`)**: Both `createTicket` (when `assignmentStrategy` is `ROUND_ROBIN` or `LEAST_LOADED`) and `assignTicket` acquire a PostgreSQL row-level lock on the `"Team"` row via `lockAndSelectTeamTechnician` inside `prisma.$transaction`.
  - Simultaneous `ROUND_ROBIN` requests serialize on the team row and advance `lastAssignedTechnicianId` one request at a time without selecting the same technician.
  - Simultaneous `LEAST_LOADED` requests serialize on the team row so each subsequent transaction observes the newly committed `ASSIGNED` ticket count from the preceding transaction.
- **Optimistic Conditional Ticket Update**: `assignTicket` additionally guards the ticket row update with `WHERE id = ticketId AND organisationId = organisationId AND status = ticket.status AND assignedToId = ticket.assignedToId AND teamId = ticket.teamId`, returning `409 Conflict` if another request modified the ticket concurrently.

---

## 7. API Usage & Permissions

### Team Management Endpoints (Authenticated + Tenant-Scoped)

| Method | Endpoint | Allowed Roles | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/teams` | `ORG_ADMIN`, `STAFF` | List teams with members and active ticket counts |
| `POST` | `/api/v1/teams` | `ORG_ADMIN` | Create a team (`name`, `description?`, `defaultStrategy?`) |
| `GET` | `/api/v1/teams/:id` | `ORG_ADMIN`, `STAFF` | Get team details and member active workloads |
| `POST` | `/api/v1/teams/:id/members` | `ORG_ADMIN` | Add/reactivate a `TECHNICIAN` in the team |
| `PATCH` | `/api/v1/teams/:id/members/:technicianId` | `ORG_ADMIN` | Set `isActive` for a team member |
| `PATCH` | `/api/v1/admin/technicians/:id/availability` | `ORG_ADMIN` | Update technician `isActive` / `isAvailable` |

### Ticket Creation Auto-Assignment (`POST /api/v1/tickets`)

- `RESIDENT`, `STAFF`, `ORG_ADMIN` can create tickets; only `STAFF` (own store) and `ORG_ADMIN` may pass `assignmentStrategy: "ROUND_ROBIN" | "LEAST_LOADED"` (requires `teamId`).
- When auto-assigned on creation, the ticket starts in `ASSIGNED` status with `assignedToId` and `teamId` populated, and records `TICKET_CREATED`, `TICKET_ASSIGNED`, and `AuditLog` (`TICKET_AUTO_ASSIGNED`).

### Ticket Assignment (`POST /api/v1/tickets/:id/assign`)

Restricted to `ORG_ADMIN` and `STAFF` (own store). Supports:

- **Manual (existing behavior preserved):**
  ```json
  { "technicianId": "<uuid>" }
  ```
  or explicitly `{ "strategy": "MANUAL", "technicianId": "<uuid>" }`.
- **Automatic within team:**
  ```json
  { "strategy": "ROUND_ROBIN", "teamId": "<uuid>" }
  ```
  or `{ "strategy": "LEAST_LOADED" }` (when `ticket.teamId` is already set).

All assignment changes record `TicketEvent` (`TICKET_ASSIGNED` or `TICKET_REASSIGNED`) and `AuditLog` entries with strategy, team ID, technician ID, and active workload count (for `LEAST_LOADED`).

---

## 8. Relevant Test Commands

Run from `backend/`:

```bash
# Unit tests (round-robin, least-loaded, tie-breaking, workload filter, cross-team/tenant guards, RBAC, Zod schemas)
npx vitest run tests/assignment.test.ts

# Integration tests (requires PostgreSQL; tests API flows, concurrency, RBAC, and isolation)
npx vitest run tests/assignmentIntegration.test.ts

# Prisma validation & TypeScript build
npx prisma validate
npm run build
```
