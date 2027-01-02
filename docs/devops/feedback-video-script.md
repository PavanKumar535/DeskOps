# DeskOps v2.0.0 – Internship Feedback Video Script

> **Status:** Ready-to-record script (actual video must be recorded and uploaded manually before LogicVeda submission).

---

## Target Duration
2–3 minutes (camera/mic recording in a quiet, well-lit environment).

---

## Speaking Script

### 1. Introduction & Overall Experience
> "Hello, I'm [Your Name], and I worked as a DevOps and Full-Stack Engineering intern on the **DeskOps – Service Desk Platform** project at LogicVeda Technology. Overall, working on DeskOps from Phase 1 foundations through Phase 2 production readiness was an intense, hands-on experience in building, testing, hardening, and releasing a real multi-tenant web application."

### 2. Technologies Used
> "Our stack combined **React, TypeScript, and Vite** on the frontend with **Node.js 22, Express, Prisma, PostgreSQL, Redis, BullMQ, and Socket.IO** on the backend, all containerized with **Docker Compose**, automated with **GitHub Actions** and **Playwright**, load-tested with **k6**, and security-scanned using **OWASP ZAP** and `npm audit`."

### 3. Features Implemented
> "Across Phase 1 and Phase 2, I contributed to **Organisation Management**, **DevOps & CI/CD automation**, **cursor-based ticket pagination** with composite PostgreSQL indexes, **OpenAPI 2.0.0 documentation**, and Phase 2 capabilities including **JSON Routing Rules (FR-2.04)**, the **Routing Dry-Run Tester (FR-2.05)**, **signed Satisfaction Surveys (FR-2.07)**, and **quiet-hours Urgent Paging (CR-2)**."

### 4. Problems Encountered & How I Solved Them
> "Two major engineering challenges stood out:
> 1. **API Performance Bottleneck:** Under 50-VU k6 load testing, unpaginated `GET /api/v1/tickets` responses averaged `2.50s` P95. By introducing cursor-based pagination, additive composite PostgreSQL indexes, and single-query joins, we brought overall P95 down to **`255.95ms`** with **0.00% errors**, passing the `NFR-05` `< 300ms` target.
> 2. **CI & Worker Reliability:** We caught and fixed Playwright E2E regressions caused by new `SURVEY_ISSUED` audit timeline events, resolved dependency security advisories (`cross-spawn`, `ws`), hardened `/ready` and `/health` endpoints to avoid leaking internal hostnames, and verified live BullMQ worker recovery after a mid-job `SIGKILL` with zero lost or duplicate SLA escalations."

### 5. What I Learned About Testing & Deployment
> "I learned that passing unit tests alone isn't enough—end-to-end Playwright suites, real Redis/BullMQ crash-recovery tests, k6 load benchmarks, and OWASP ZAP scans catch issues that unit tests miss, such as N+1 queries, unpaginated payloads, security header gaps, and CI workflow trigger gaps."

### 6. Closing
> "Thank you to the LogicVeda team and my teammates for the guidance and collaboration throughout this internship."
