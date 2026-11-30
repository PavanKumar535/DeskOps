# DeskOps – Team Rehearsal Readiness Checklist

This checklist tracks preparation, individual practice, and live verification for the Week 4 team presentation milestone.

---

## 1. Team Presentation Tracking Matrix

| Team Member | Role & Module | 5-Minute Explanation | Client Rule Demo (FR-1.08) | Worker-Stop Rehearsal | Overall Status |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Pavan (Engineer D)** | Platform, DevOps, Reliability & Infrastructure | [x] Prepared<br>[ ] Rehearsed Live | [x] Prepared<br>[ ] Rehearsed Live | [x] Prepared<br>[ ] Rehearsed Live | **Ready for Live Rehearsal** |
| **Paavan (Engineer B)** | Core Ticketing, Lifecycle & Business Rules | [x] Prepared<br>[ ] Rehearsed Live | [x] Prepared<br>[ ] Rehearsed Live | [x] Prepared<br>[ ] Rehearsed Live | **Ready for Live Rehearsal** |

---

## 2. Preparation Checklist (What Has Been Completed)

- [x] **Team Member Mapping:** Confirmed roles based on `docs/work-distribution.md` and commit history.
- [x] **Individual Outlines:** Created 4-heading outlines for every member in `docs/presentation/team-rehearsal-outline.md`.
- [x] **Speaking Scripts:** Authored conversational, under-5-minute scripts referencing actual codebase files in `docs/presentation/team-speaking-scripts.md`.
- [x] **Client Rule Documentation:** Authored step-by-step walkthrough covering happy paths, 404 security cloaking, and 403 closure denials in `docs/presentation/client-rule-demo.md`.
- [x] **Environment Status:** Clarified that the live URL is **Staging (`onrender.com`)**; verified staging health (`200 OK`).
- [x] **Worker-Stop Rehearsal Procedure:** Documented safe local test steps, BullMQ lock semantics, stall detection, and `upsert: true` idempotency in `docs/presentation/worker-stop-rehearsal.md`.
- [x] **OpenAPI & Builds Verified:** TypeScript and Vite builds passing cleanly (`Exit Code 0`).

---

## 3. Live Action Checklist (What the Team Must Execute Live)

### During Team Practice:
- [ ] **Pavan (Engineer D):** Practice delivery of speaking script without reading slides (Target: < 4 minutes).
- [ ] **Paavan (Engineer B):** Practice delivery of speaking script without reading slides (Target: < 4 minutes).
- [ ] **Client Rule Live Walkthrough:** Log into staging with Store Manager credentials and demonstrate:
  - [ ] Store-filtered ticket list.
  - [ ] Closing a store-owned ticket.
  - [ ] Access denial (`404`) when requesting another store's ticket ID.
- [ ] **Worker-Stop Rehearsal Walkthrough:**
  - [ ] Run test worker locally or explain code lines 85–106 in `thumbnail.worker.ts` with lock duration and stall handling.
  - [ ] Demonstrate idempotent Supabase write (`upsert: true`).

### Final Assessment & Mentor Q&A:
- [ ] Answer mentor question on sequential CI tests vs parallel tests (Pavan).
- [ ] Answer mentor question on 404 cloaking vs 403 enumeration prevention (Paavan).
- [ ] Confirm team alignment before final client demonstration.
