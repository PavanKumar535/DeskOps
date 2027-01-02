# DeskOps v2.0.0 – Phase 2 Demo Video Recording Script

> **Status:** Ready-to-record script (actual screen recording must be captured manually against the live production deployment once Render production URLs are live).  
> **Replaces:** Outdated December 2026 Phase 1 demo video.

---

## Target Duration
5–7 minutes (`1080p`, audio + screen capture).

## Pre-Recording Checklist
- Open the live production Frontend URL in a clean incognito browser window.
- Confirm `/health` and `/ready` on the production Backend URL return `200 OK`.
- Have test credentials ready for `ORG_ADMIN`, `STAFF`, `TECHNICIAN`, and `RESIDENT` (or Staging/Production demo accounts).

---

## Scene-by-Scene Walkthrough (All 14 Required Topics)

### 1. DeskOps Homepage & 2. Login (0:00 – 0:45)
- Show the DeskOps landing/login screen (`DeskOps` branding, `Isolated` multi-tenant workspace).
- Sign in first as `ORG_ADMIN` (`admin@acme.com`).

### 3. Role-Based Dashboard (0:45 – 1:15)
- Show the `ORG_ADMIN` dashboard metrics, navigation sidebar, and tenant isolation badge.
- Briefly highlight how `ORG_ADMIN` sees organisation-wide tickets and configuration tabs.

### 4. Organisation Management (1:15 – 1:50)
- Open **Organisation** view.
- Show organisation profile, unique organisation code (`ORG-...`), property/unit structure, and admin-only edit controls.

### 5. Ticket Creation (1:50 – 2:30)
- Switch to `RESIDENT` (`resident@acme.com`) or create a ticket from the dashboard (`Raise New Maintenance Ticket`).
- Show automatic unit locking for residents, priority selection (`HIGH`), category, and ticket creation.

### 6. Ticket Assignment & 7. Ticket Lifecycle (2:30 – 3:30)
- Sign in as `STAFF` / `ORG_ADMIN`, open the newly created ticket.
- Demonstrate `NEW → TRIAGED → ASSIGNED → IN_PROGRESS → RESOLVED → CLOSED` transitions and the chronological audit timeline.
- Highlight role-based button visibility and `TECHNICIAN` work execution.

### 8. SLA Information (3:30 – 4:00)
- Show the SLA response/resolution deadlines on the ticket detail view, `ON_HOLD` SLA pause/resume behaviour, and mention BullMQ delayed job persistence across worker restarts (`SIGKILL` recovery verified).

### 9. JSON Routing Rules (`FR-2.04`) (4:00 – 4:40)
- Open the **Routing Rules** tab as `ORG_ADMIN`.
- Show JSON rule configuration matching ticket priority/category/property to a target team, and explain tenant isolation and Zod validation.

### 10. Routing Dry-Run Tester (`FR-2.05`) (4:40 – 5:10)
- Use the **Dry-Run Tester** panel with sample ticket attributes.
- Show the predicted matching rule and target team, confirming that no real ticket is created or modified.

### 11. Satisfaction Survey (`FR-2.07`) (5:10 – 5:45)
- Open a `RESOLVED` ticket and show the `SURVEY_ISSUED` audit event.
- Open the signed single-use satisfaction survey view, submit a rating & feedback, and confirm duplicate submissions are rejected.

### 12. Urgent Paging (`CR-2`) (5:45 – 6:10)
- Show/explain quiet-hours (`22:00–07:00`) urgent paging escalation for `URGENT` tickets with idempotent notification deduplication.

### 13. Ticket Pagination (`NFR-04` / `NFR-05`) (6:10 – 6:35)
- Return to the **Ticket Queue**, filter/sort tickets, and click **Next / Previous** cursor pagination controls.
- Highlight the `p95 < 300ms` performance improvement (`255.95ms` at 50 VUs in k6).

### 14. Production Application Closing Shot (6:35 – 7:00)
- Show the live production URL in the browser address bar, `/health` returning `200 OK`, and summarize `v2.0.0` readiness.
