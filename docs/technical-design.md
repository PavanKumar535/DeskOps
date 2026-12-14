Project: DeskOps – Service Desk Platform with an SLA Engine
Phase: Phase 1 – Ticketing Core
Version: 0.1
Status: Draft
Prepared on: 13 November 2026
This document describes the proposed design for Phase 1 of DeskOps.

The purpose of the application is to manage maintenance requests raised by residents. Service-desk staff will review incoming requests and assign them to technicians. Technicians will update the progress of their assigned work until the issue is resolved.

The application must also maintain a record of ticket activities so that users with the appropriate permissions can see what happened and when.

This document covers the organisation structure, user permissions, ticket workflow and ticket history.
The application will support multiple facilities companies. Each company will have its own properties, units, residents, technicians and tickets.

The following entities are required:
Entity	Description
Organisation	The facilities company using the platform.
Property	A building or site managed by an organisation.
Unit	An apartment, office or other space within a property.
Resident	A user associated with a unit who can raise maintenance requests.
Technician	A staff member who handles maintenance work based on skills and property coverage.
Ticket	A maintenance request created by a resident or an authorised user.
- One organisation can have multiple properties.
- One property can contain multiple units.
- Residents are associated with their respective units.
- Technicians belong to an organisation and have defined skills and property coverage.
- Tickets are associated with the organisation, property, unit and user who created them.
Data belonging to one organisation must not be accessible to users of another organisation.

The backend will check the authenticated user's organisation before accessing or modifying organisation-related records.
The application will have different access levels depending on the user's role.

The initial roles considered for the permission matrix are Resident, Staff, Technician and Organisation Admin.

The following table is the proposed starting point for team discussion.
Action	Resident	Staff	Technician	Organisation Admin
Create ticket for own unit	Yes	Optional	No	Optional
View own tickets	Yes	Yes	Yes	Yes
View tickets within permitted scope	No	Yes	Assigned tickets	Own organisation
Triage ticket	No	Yes	No	To confirm
Assign technician	No	Yes	No	To confirm
Update ticket progress	No	Limited	Assigned tickets	To confirm
Add public comment	Yes	Yes	Yes	Yes
Add internal comment	No	Yes	Yes	To confirm
Manage organisation users	No	No	No	Yes
1. Residents should only be able to access tickets associated with their own units.
2. Technicians should be able to access tickets assigned to them or otherwise within their authorised scope.
3. Staff should be able to manage tickets within their permitted organisational scope.
4. Organisation Admins should manage users and organisational information belonging to their organisation.
5. Internal comments must not be visible to residents.
6. Access restrictions must be checked by the backend API.
The permissions marked as Optional or To confirm will be finalised after discussion with the team and mentor.

### 3.3 Client-Specific Business Rules (FR-1.08: Coppergate Retail Services)

Each ticket belongs to one physical store, and Store Managers can view and close tickets only for their assigned store, while Head Office users can view and close tickets across all stores within their organisation.

#### Store Manager (STAFF) Restrictions
- **Store Scoping:** Store Managers can view only tickets belonging to their assigned store (mapped via `user.unit.propertyId`).
- **Ticket Closure:** Store Managers can close tickets belonging only to their own store.
- **Direct Retrieval Protection:** Store Managers cannot view another store's ticket, even by directly accessing its ticket ID. Direct requests return `404 Not Found` to prevent information leakage and store enumeration.
- **Event History Protection:** Store Managers cannot view another store's ticket event history. Requests return `404 Not Found`.
- **Cross-Store Closure Denial:** Store Managers cannot close another store's ticket. Direct close requests are explicitly rejected with `403 Forbidden` (`"Store managers can only close tickets for their own store"`).
- **Tampering & Creation Protection:** Store Managers cannot bypass restrictions by modifying request parameters, query strings, or request bodies. Ticket creation is also restricted to the manager's assigned store (`403 Forbidden` if another store's `propertyId` is supplied).

#### Head Office (ORG_ADMIN) Permissions
- **Multi-Store Access:** Head Office users have organisation-wide visibility across all stores within their organisation.
- **Multi-Store Closure:** Head Office users can view and close tickets across all stores within their organisation.
- **Tenant Boundary:** Head Office users cannot access, modify, or close tickets belonging to another organisation (`404 Not Found` via tenant scoping).

#### Resident (RESIDENT) Restrictions
- Residents can access tickets only for their own unit or created by them.
- Residents cannot close tickets under any circumstances; close requests are rejected with `403 Forbidden` (`"Forbidden: You do not have permission to close tickets"`).

#### Backend Enforcement Architecture
- **Server-Side Store Derivation (`getUserStoreId`):** The authenticated user's store identity is resolved on the server from PostgreSQL (`user.unit.propertyId`) using `getUserStoreId(userId, organisationId)`. Client-supplied store IDs in request bodies or parameters are never trusted.
- **Store Access Assertion (`assertStoreAccess`):** For `STAFF` users, `assertStoreAccess(ticket, actor, organisationId)` validates that `ticket.propertyId === storeId`. Any mismatch results in a `404 Not Found` response.
- **Ticket Listing Enforcement:** In `getTickets()`, listing queries for `STAFF` are strictly filtered by `where.propertyId = storeId` on the backend.
- **Ticket Retrieval Enforcement:** In `getTicketById()`, `assertStoreAccess()` blocks unauthorized reads with `404 Not Found`.
- **Event History Enforcement:** In `getTicketEvents()`, `assertStoreAccess()` blocks unauthorized timeline reads with `404 Not Found`.
- **Ticket Closure Enforcement:** In `closeTicket()`, explicit authorization verifies that `actor.role === STAFF` matches `ticket.propertyId === storeId`, returning `403 Forbidden` on mismatch.
- **Organisation-Level Tenant Isolation:** Tenant-scoped ticket operations enforce organisation-level isolation through the existing Prisma queries, composite keys where applicable, and tenant middleware.

Every ticket must follow a controlled workflow.

The statuses specified in the project requirements are:
Status	Description
New	The request has been submitted.
Triaged	The request has been reviewed and categorised.
Assigned	A technician has been assigned.
In Progress	The technician has started working on the issue.
On Hold	Work has been temporarily paused.
Resolved	The reported issue has been fixed.
Closed	The ticket has been formally completed.
New → Triaged → Assigned → In Progress → Resolved → Closed

An additional workflow is required when work is temporarily paused:

In Progress → On Hold → In Progress

Tickets must also support reopening within a configurable time window.

The exact permitted transitions and reopening duration will be confirmed with the mentor before implementation.

The backend must prevent invalid status changes, even if a user attempts to bypass the frontend.
The application must maintain a history of important ticket activities.

Whenever a ticket changes status, the system must record:
- Ticket ID
- Organisation ID
- Previous status
- New status
- Event type
- User who performed the action
- Date and time of the action
For example:
Activity	Previous Status	New Status	Performed By
Ticket created	-	New	Resident
Ticket reviewed	New	Triaged	Staff
Technician assigned	Triaged	Assigned	Staff
Work started	Assigned	In Progress	Technician
Work completed	In Progress	Resolved	Technician
Ticket closed	Resolved	Closed	Authorised user
The ticket history should be displayed as a timeline.

Previous events must be retained when the ticket status changes. The application should not simply overwrite the current status without recording the change.

Where possible, the ticket update and corresponding history event should be saved together in a database transaction.
The implementation will follow the technology stack specified in the official Phase 1 requirements.
Component	Technology
Frontend	React 18, TypeScript and Vite
UI styling	Tailwind CSS
Backend	Node.js 22, TypeScript and Express
Database	PostgreSQL
ORM	Prisma
Validation	Zod
Cache and background jobs	Redis and BullMQ
Real-time updates	Socket.io
File storage	Cloudflare R2 or AWS S3
Containerisation	Docker and Docker Compose
CI/CD	GitHub Actions
Deployment	Render
Any proposed change to the specified technology stack must receive written mentor approval and be documented.
The following points need to be discussed before implementation:
1. Final approval of the role-by-action permission matrix.
2. Permissions for Organisation Admins when managing ticket status and assignments.
3. Whether technicians can close tickets directly.
4. Whether residents can reopen tickets.
5. Exact ticket reopening duration.
6. Team-specific client requirement (FR-1.08: Coppergate Retail Services) – Approved and fully implemented.
This is the initial technical design draft prepared using the DeskOps Phase 1 requirements and the supplied development guides.

The FR-1.08 client-specific permission rules have been documented and implemented. Any further changes will be incorporated following team and mentor review.



# 4. Phase 2 Requirements — SLA Engine and Routing

**Source:** DeskOps Phase 2: SLA Engine and Routing — Project Requirements Document
**Document ID:** LV-WD-DESKOPS-P2
**Version:** 1.0
**Issue date:** 12 November 2026
**Phase period:** 7 December 2026 – 7 January 2027
**Target release:** v2.0.0

This section extends the existing Phase 1 technical design. It records the mandatory Phase 2 functional requirements, non-functional requirements and acceptance criteria. Phase 2 adds service-level management and automatic ticket routing to the team's v1.0.0 application.

## 4.1 Functional Requirements (FR-2.01 to FR-2.08)

All eight functional requirements are mandatory for release acceptance.

| ID | Requirement | Requirement Summary | Primary Module / Owner |
|---|---|---|---|
| FR-2.01 | SLA Policies | Configure first-response and resolution targets by property, category and priority. Measure targets in business hours and account for a holiday calendar. | SLA Engine — Engineer C |
| FR-2.02 | SLA Clock | Pause the SLA clock while a ticket is On Hold and resume it when the ticket leaves that state. | SLA Engine — Engineer C; Ticket integration — Engineer B |
| FR-2.03 | Breach Handling | Raise a warning at 75% of the target and an escalation at 100%. Use delayed jobs and reschedule them whenever the ticket changes. | Automation — Engineer C; Notifications — Engineer D |
| FR-2.04 | Routing Rules | Let administrators build routing rules, such as Plumbing + Tower B → Team X, high priority. Store rules as JSON and evaluate them in order. | Routing — Engineer C |
| FR-2.05 | Rule Testing | Provide a dry-run tester showing which rule a sample ticket would match. | Routing — Engineer C; UI support — Engineer D |
| FR-2.06 | Assignment Strategies | Within a team, assign tickets round-robin or to the least-loaded technician. | Tickets — Engineer B; Routing — Engineer C |
| FR-2.07 | Satisfaction Survey | Send a survey on resolution with a one-click rating link protected by a signed, single-use token. | Notifications — Engineer D |
| FR-2.08 | Client-Specific Rule | Implement the additional rule assigned to the team's own client in this Phase and cover it with at least one automated test. | Owner to be confirmed from LogicVeda Team Workspace |

### Implementation Notes

1. SLA calculations must use business hours and the configured holiday calendar, not simple elapsed wall-clock time.
2. Ticket state changes must trigger the correct pause, resume, reschedule or cancellation behaviour for related SLA jobs.
3. Delayed jobs must re-check the current ticket state before acting, preventing obsolete jobs from sending false warnings or escalations.
4. Routing rules must be evaluated in stored order.
5. A dry-run must report the matching rule without changing or assigning the sample ticket.
6. Assignment strategies must operate within the eligible team and technician scope.
7. Survey rating links must use signed, single-use tokens.
8. FR-2.08 must be finalised after checking the team's assigned client rule in the LogicVeda Team Workspace.

## 4.2 Non-Functional Requirements (NFR-01 to NFR-11)

The brief states that a release missing any NFR is not accepted, regardless of the number of features delivered.

| ID | Area | Requirement | Verification Evidence |
|---|---|---|---|
| NFR-01 | Tenancy | Every table carries `organisationId`; every query is scoped by middleware, not manual filtering. | Automated test: Organisation A user requests Organisation B's record by ID and receives `404`. |
| NFR-02 | Access Control | Maintain the role-by-action permission matrix in code and in the design document. | Every protected route has a permitted-role test and a denied-role test. |
| NFR-03 | Data Integrity | Concurrent writes must not corrupt data; use transactions, unique constraints and row locks. | Automated test fires 20 parallel requests at the critical write. |
| NFR-04 | API Standard | Use versioned `/api/v1` routes, Zod validation, uniform errors, cursor pagination and idempotency keys on create endpoints. | OpenAPI specification published at `/docs`. |
| NFR-05 | Performance | p95 below 300 ms for list/detail APIs at 50 virtual users; Lighthouse score 90+ on key pages. | k6 and Lighthouse reports in release notes. |
| NFR-06 | Reliability | Jobs retry with backoff; failed jobs enter a dead-letter queue with an admin view; provide `/health` and `/ready`. | Stop a worker mid-job during the demo and verify recovery. |
| NFR-07 | Security | Hash passwords with Argon2 or bcrypt; rotate refresh tokens; configure Helmet and CORS allow-list; validate file type/size; keep secrets out of Git. | OWASP ZAP baseline scan has no high-severity finding. |
| NFR-08 | Observability | Structured JSON logs with request ID; Sentry on frontend and backend. | Reviewer triggers an error and locates it in Sentry. |
| NFR-09 | Audit | Record who changed what and when for every business-critical record. | Audit view in admin interface. |
| NFR-10 | Testing | 70% service coverage; Playwright covers the main user journey; all tests run in CI. | CI passes on the release tag. |
| NFR-11 | Documentation | Maintain technical design, ADRs, OpenAPI, runbook and release notes. | Reviewed at release review. |

## 4.3 Team Module Ownership and Platform Responsibilities

The following is the ownership table from Section 8 of the Phase 2 brief.

| Role | Product Module Owned | Platform Responsibility |
|---|---|---|
| Engineer A | Identity: authentication, organisations (tenants), invitations, roles and permissions | Security: OWASP checklist, rate limits, secret scanning and ZAP scan report |
| Engineer B | Tickets and the request portal | Data: schema, migrations, indexes, seed data and query performance |
| Engineer C | Phase 1 email-to-ticket, attachments and real-time updates; from Phase 2 onward, SLA engine, routing and automation | Asynchronous work: BullMQ workers, retries, dead-letter handling and webhooks |
| Engineer D | Analytics, notifications and settings | Delivery: Docker, CI/CD, staging and production, Sentry, logs and k6 load test |

### Design Implications

- Engineer B's ticket module must expose reliable ticket events and state changes for SLA clock handling, routing and satisfaction surveys.
- Engineer C's SLA and routing services depend on accurate ticket, property, category, priority and assignment data.
- Engineer D's notification work consumes events such as SLA warnings, escalations and ticket resolution.
- Engineer A's identity and tenant controls apply to every module and every organisation-scoped operation.
- These assignments do not remove cross-module integration and review responsibilities.

## 4.4 Acceptance Criteria (AC-2.1 to AC-2.5)

The release is accepted only when every criterion below is met, in addition to all functional and non-functional requirements.

| ID | Acceptance Criterion | Required Verification | Main Owners |
|---|---|---|---|
| AC-2.1 | SLA calculation is correct across non-working time. | Automated fake-clock tests pass across a weekend and a holiday. | Engineer C and Engineer B |
| AC-2.2 | Escalations survive a failure. | Stop a worker mid-job; no escalation is lost. | Engineer C and Engineer D |
| AC-2.3 | Performance and security evidence is provided. | Attach k6 and ZAP reports to release notes. | Engineer D and Engineer A |
| AC-2.4 | Change request CR-2 is live. | Demonstrate on production and include impact estimate in release notes. | Relevant module owners; Engineer D coordinates delivery |
| AC-2.5 | Client-specific requirement is extended to this Phase. | Automatic checks on LogicVeda and demonstration at review. | Owner to be confirmed after exact client rule is verified |

## 4.5 Phase 2 Change Request (CR-2)

**Requirement:** Urgent tickets raised between 22:00 and 07:00 must page the on-call technician. Non-urgent tickets wait for business hours.

The team must prepare a short impact estimate.

### What Changes

Ticket intake and priority handling identify urgent tickets raised in the specified night window and trigger the on-call paging path. Non-urgent tickets are deferred until business hours.

### Effort

Estimate changes to ticket intake, routing, on-call configuration, notifications, tests and deployment after reviewing the current implementation.

### Risks

- Incorrect time-window handling.
- Timezone assumptions.
- Duplicate pages.
- Missing on-call configuration.
- Non-urgent tickets being processed outside business hours.

### Required Evidence

Production demonstration and the impact estimate/outcome recorded in release notes.

The brief does not specify a paging provider or detailed on-call roster/configuration format. These must be agreed by the team and mentor.

## 4.6 Phase 2 Milestones

| Milestone | Deliverable | Due Date |
|---|---|---|
| M2.1 | Technical design approved, including SLA model, job list and rule format | 9 December 2026 |
| M2.2 | Foundations live on staging: business-hours calendar, delayed jobs and fake clock for tests | 11 December 2026 |
| M2.3 | Core flows complete on staging | 20 December 2026 |
| M2.4 | Client issues change request CR-2 | 21 December 2026 |
| M2.5 | Submission window opens on LogicVeda | 2 January 2027 |
| M2.6 | Production release v2.0.0 tagged and submitted | 7 January 2027, 11:59 pm IST |
| M2.7 | Release review: live demonstration and individual questions | Scheduled by mentor after submission |

## 4.7 Technology Standard and Engineering Constraints

A deviation from the Phase 2 technology standard requires the mentor's written approval and an ADR.

| Layer | Required Standard |
|---|---|
| Frontend | React 18 + TypeScript (Vite), TanStack Query, React Hook Form + Zod, Tailwind CSS, Playwright |
| Backend | Node.js 22 + TypeScript, Express or NestJS in layers (routes, services, repositories), Zod validation, OpenAPI via Swagger |
| Data | PostgreSQL (Neon or Supabase free tier) with Prisma migrations; Redis (Upstash) for cache, rate limits and queues |
| Jobs and Real Time | BullMQ workers; Socket.io |
| File Storage | S3-compatible storage (Cloudflare R2 or AWS S3) with presigned uploads |
| Delivery | Docker and docker-compose; GitHub Actions; Render (staging and production) |
| Quality and Operations | Vitest + Supertest, Playwright, k6, OWASP ZAP baseline scan, pino structured logs, Sentry |

### Engineering Rules

1. `main` is protected. Changes arrive through pull requests, CI must pass, and one teammate must approve using the PR template.
2. Use conventional commits, semantic versioning and a `CHANGELOG.md` for each release.
3. Make schema changes only through Prisma migrations.
4. Do not commit secrets. Commit `.env.example`; run secret scanning in CI.
5. Record significant architectural decisions as one-page ADRs under `/docs/adr`.
6. Never use production data in development; seed scripts generate labelled sample data.

## 4.8 Phase 2 Release Deliverables

| ID | Deliverable |
|---|---|
| D-2.1 | Git tag `v2.0.0` on `main` with passing CI; mentor has repository access |
| D-2.2 | Staging and production URLs with one test login per role using labelled sample data |
| D-2.3 | Technical design document and ADRs updated for this release |
| D-2.4 | OpenAPI documentation live at `/docs`; Postman or Bruno collection in repository |
| D-2.5 | Test report: coverage summary, Playwright run, tenant-isolation and concurrency tests |
| D-2.6 | k6 load-test summary and ZAP scan report |
| D-2.7 | Release notes: delivered stories, CR-2 impact estimate and outcome, known issues |
| D-2.8 | Runbook: deploy, roll back, rotate a secret and replay a dead-letter job |
| D-2.9 | Individual contribution statement for each intern: module, platform responsibility and PR links |

## 4.9 Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Business-hours arithmetic is wrong at edge cases. | Write fake-clock tests first, including weekends, holidays and On Hold periods. |
| Delayed jobs fire for tickets that have since changed. | Reschedule or cancel jobs on every ticket update; each job checks current state before acting. |
| Defects are carried over from v1.0.0. | List known issues from the Phase 1 review and fix them in the first week. |

## 4.10 Open Points Requiring Confirmation

1. Confirm the exact client-specific rule assigned to this team in the LogicVeda Team Workspace before finalising FR-2.08 and AC-2.5 ownership.
2. Agree the on-call technician source, paging mechanism and configuration for CR-2; the brief specifies the behaviour but not the provider or roster format.
3. Confirm business-hours calendars, holiday data and timezone handling for each property.
4. Confirm the final routing-rule JSON schema and supported conditions/actions with the mentor.
5. Confirm operational thresholds and dashboards for delayed-job failures, dead-letter queues and SLA escalations.

**Source Boundary:** Requirement IDs, mandatory behaviours, verification methods, milestones, role definitions and technology standards are taken from the Phase 2 requirements brief. Primary/supporting module mappings are design-level ownership interpretations based on the role table in Section 8. Items marked for confirmation are not specified in sufficient detail by the brief.


## 5. Phase 2 Design — SLA Model, Jobs and Routing Rules

**Status:** Draft — Pending mentor review and approval
**Phase:** DeskOps Phase 2 — SLA Engine and Routing
**Target release:** v2.0.0

### 5.1 SLA Model

The SLA Engine will maintain separate first-response and resolution targets for each ticket. Targets will be configurable according to organisation, property, category and priority.

**Business-hours calculation**

1. SLA time is counted only during the business hours configured for the ticket's property and its applicable timezone. Time outside the configured working days and working-hour windows is excluded.
2. Dates in the property's configured holiday calendar are treated as non-working days and do not contribute to elapsed SLA time.
3. When a ticket enters the `On Hold` state, its SLA clock pauses and the remaining business time is preserved. The clock resumes when the ticket leaves `On Hold`.

**SLA policy data model**

| Field | Description |
|---|---|
| id | Unique SLA policy identifier |
| organisationId | Organisation owning the policy |
| propertyId | Property to which the policy applies |
| category | Ticket category |
| priority | Ticket priority |
| firstResponseTargetMinutes | First-response target in business minutes |
| resolutionTargetMinutes | Resolution target in business minutes |
| businessCalendarId | Reference to the applicable business-hours calendar |
| warningThreshold | 75% of the applicable target |
| escalationThreshold | 100% of the applicable target |
| isActive | Whether the policy is active |

**Business-hours calendar**

The calendar stores the property's timezone, working days, daily start and end times, and holiday dates. The SLA calculation service uses this calendar to calculate the next eligible business-time deadline.

**SLA clock state**

Each ticket's SLA tracking record will maintain:

- `startedAt`: when the SLA measurement begins.
- `targetDueAt`: calculated deadline using business hours.
- `elapsedBusinessMinutes`: business time consumed.
- `remainingBusinessMinutes`: business time remaining.
- `pausedAt`: time when the ticket entered On Hold.
- `resumedAt`: time when the ticket left On Hold.
- `warningSentAt`: whether the 75% warning has been sent.
- `escalatedAt`: whether the 100% escalation has been performed.
- `status`: Running, Paused, Met or Breached.

First-response tracking stops when the first qualifying staff response is recorded. Resolution tracking stops when the ticket is resolved.

### 5.2 SLA Delayed Job List

BullMQ with Redis will manage delayed SLA jobs. Jobs will be scheduled or rescheduled whenever relevant ticket information or SLA state changes.

| Job name | Trigger time | Checks before acting |
|---|---|---|
| `sla.first-response.warning` | When 75% of the first-response target is consumed | Ticket exists, organisation matches, SLA is active, ticket is not On Hold, and no previous warning exists. |
| `sla.first-response.escalation` | When 100% of the first-response target is consumed | Ticket is still awaiting first response, SLA is active, deadline is reached, and escalation has not already occurred. |
| `sla.resolution.warning` | When 75% of the resolution target is consumed | Ticket is not resolved or closed, SLA is active, ticket is not On Hold, and no previous warning exists. |
| `sla.resolution.escalation` | When 100% of the resolution target is consumed | Ticket remains unresolved, SLA is active, deadline is reached, and escalation has not already occurred. |
| `sla.reschedule` | On ticket priority, category, property or relevant SLA policy changes | Recalculate the deadline using the latest ticket data and business calendar; replace obsolete delayed jobs. |
| `sla.pause` | When ticket status changes to On Hold | Record pause time and remaining business minutes; prevent warning and escalation jobs from acting. |
| `sla.resume` | When ticket leaves On Hold | Restore the remaining business time, calculate a new deadline and schedule the required delayed jobs. |
| `sla.cancel` | When the applicable SLA is completed or no longer applicable | Verify the current ticket state and cancel obsolete delayed jobs. |

**Job execution safeguards**

- Every job must re-fetch the latest ticket and SLA state before performing an action.
- Jobs must be organisation-scoped and idempotent to prevent duplicate warnings or escalations.
- If a ticket changes, outdated jobs must be cancelled or replaced with jobs based on the updated deadline.
- A worker retry must not create duplicate notifications or escalations.
- Job failures must use retry/backoff handling and a dead-letter queue for jobs that exhaust retries.

### 5.3 Routing Rule JSON Format

Routing rules will be stored as JSON and evaluated in their configured order. The first matching rule will determine the routing action. Administrators will be able to test rules using a dry-run without changing the sample ticket.

**Example routing rule**

The following example routes high-priority Plumbing tickets from Tower B to the configured maintenance team.

```json
{
  "version": 1,
  "rules": [
    {
      "id": "route-plumbing-tower-b",
      "name": "High Priority Plumbing - Tower B",
      "enabled": true,
      "priority": 1,
      "conditions": {
        "all": [
          {
            "field": "category",
            "operator": "equals",
            "value": "Plumbing"
          },
          {
            "field": "propertyName",
            "operator": "equals",
            "value": "Tower B"
          },
          {
            "field": "priority",
            "operator": "equals",
            "value": "HIGH"
          }
        ]
      },
      "actions": {
        "assignToTeamId": "<TEAM_ID>",
        "assignmentStrategy": "LEAST_LOADED",
        "priority": "HIGH"
      },
      "stopProcessing": true
    }
  ]
}
```

**Routing evaluation behaviour**

1. Load enabled rules for the ticket's organisation in configured priority order.
2. Evaluate all conditions in a rule using the current ticket data.
3. Execute the actions of the first matching rule.
4. Stop evaluating further rules when `stopProcessing` is true.
5. If no rule matches, use the configured default assignment process.
6. Validate team eligibility and organisation ownership before assignment.

**Dry-run behaviour**

The routing tester will accept a sample ticket and return the matched rule ID, rule name, conditions evaluated and proposed assignment. It will not update the ticket or assign a technician.

### 5.4 Module Ownership

| Component | Responsible module | Owner |
|---|---|---|
| SLA policy and business-hours calendar | SLA Engine | Engineer C |
| SLA clock and delayed job processing | SLA Engine / Automation | Engineer C |
| Ticket state integration for pause and resume | Tickets and Request Portal | Engineer B |
| Routing rules and rule evaluation | Routing | Engineer C |
| Routing configuration interface | Settings | Engineer D |
| Technician assignment integration | Tickets and Request Portal | Engineer B |
| Escalation and warning notifications | Notifications | Engineer D |

### 5.5 Mentor Review and Open Decisions

The following decisions require mentor confirmation before implementation:

- Default business days, working hours and timezone for each property.
- Actual first-response and resolution target durations for each priority/category combination.
- Escalation recipient and notification channel.
- Default routing behaviour when no rule matches.
- Whether the proposed JSON structure and assignment strategy meet the team's requirements.

**Approval status:** Pending mentor review. Record the mentor's feedback and any approved changes here before implementation.
