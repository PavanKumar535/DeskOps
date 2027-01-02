# DeskOps v2.0.0 – k6 Performance Test Report

**Date:** 2 January 2027  
**Tool:** `grafana/k6:latest` (Docker)  
**Script:** [`docs/devops/k6/deskops-load-test.js`](./k6/deskops-load-test.js)  
**Exported Summary (token redacted):** [`docs/devops/k6/summary.json`](./k6/summary.json)  
**Target Environment:** Local Docker Compose (`http://host.docker.internal:5001`, PostgreSQL 16 + Redis 7 healthy, hardened `deskops-backend` image)  
**Status:** **EXECUTED — Functional Reliability `PASS` (`0.00%` errors) / NFR-05 Latency Thresholds `FAIL` (`K6_EXIT=99`)**  

---

## 1. Test Configuration

- **Stages (90s total):**
  - `15s` ramp to `10` VUs
  - `30s` ramp to `50` VUs (NFR-05 target load)
  - `30s` sustained at `50` VUs
  - `15s` ramp down to `0` VUs
- **Setup:** Single `POST /api/v1/auth/login` with seeded `ORG_ADMIN` account (avoids rate-limiting repeated logins).
- **Thresholds:** `http_req_failed < 1%`, `deskops_api_errors < 1%`, `deskops_health_duration_ms p(95) < 150ms`, list/detail/org `p(95) < 300ms`.

---

## 2. Actual k6 Results (50 VUs, DB-Backed)

| Metric | Value | Threshold | Result |
|---|---:|---|---|
| **Total HTTP Requests (`http_reqs`)** | **4,076** | — | — |
| **Throughput** | **44.93 req/s** | — | — |
| **Iterations Completed** | **815** | — | — |
| **Checks Passed** | **4,077 / 4,077 (100.00%)** | — | **PASS** |
| **HTTP Failure Rate (`http_req_failed`)** | **0.00%** (`0 / 4,076`) | `< 1%` | **PASS** |
| **Custom Error Rate (`deskops_api_errors`)** | **0.00%** (`0 / 4,075`) | `< 1%` | **PASS** |
| **Data Received** | **367 MB** (`4.0 MB/s`) | — | *(Root cause clue — see §3)* |
| **Data Sent** | **1.9 MB** (`21 kB/s`) | — | — |

### Per-Endpoint Latency Breakdown

| Endpoint / Custom Metric | Avg | Min | Med | P90 | P95 | Max | Threshold | Status |
|---|---:|---:|---:|---:|---:|---:|---|---|
| `GET /health` (`deskops_health_duration_ms`) | 69.61 ms | 2.12 ms | 61.96 ms | 140.56 ms | **170.46 ms** | 322.09 ms | `p(95) < 150ms` | **FAIL** |
| `GET /api/v1/organisation` (`deskops_org_duration_ms`) | 298.46 ms | 5.52 ms | 235.43 ms | 590.35 ms | **870.27 ms** | 3.00 s | `p(95) < 300ms` | **FAIL** |
| `GET /api/v1/tickets` (`deskops_ticket_list_duration_ms`) | 1.11 s | 49.04 ms | 987.70 ms | 2.15 s | **2.50 s** | 4.03 s | `p(95) < 300ms` | **FAIL** |
| `GET /api/v1/tickets/:id` (`deskops_ticket_detail_duration_ms`) | 1.06 s | 10.34 ms | 934.59 ms | 2.27 s | **2.59 s** | 3.66 s | `p(95) < 300ms` | **FAIL** |
| **Overall (`http_req_duration`)** | 610.78 ms | 2.12 ms | 343.73 ms | 1.64 s | **2.15 s** | 4.03 s | — | — |

> **Security Hygiene Note:** k6's `--summary-export` includes `setup_data.token`; the dev JWT inside `docs/devops/k6/summary.json` was redacted to `[REDACTED_DEV_JWT]` immediately after the run.

---

## 3. Root-Cause Diagnosis (Evidence-Backed)

Direct measurement of `GET /api/v1/tickets` on the local database immediately after the k6 run:
- **Response payload size:** **`440,976 bytes` (~441 KB) per single request**
- **Tickets returned:** **`368` tickets in one unpaginated array** (accumulated from seeds and integration tests)
- **Why every endpoint slowed down at 50 VUs:**
  1. `GET /api/v1/tickets` has **no cursor pagination** (`NFR-04` requires cursor pagination) and eagerly includes `property`, `unit`, `team`, `creator`, and `assignedTo` for all 368 rows.
  2. At 50 concurrent VUs, streaming `367 MB` of JSON in 90 seconds saturated Node.js single-threaded JSON serialization and event-loop latency — even inflating `GET /health` P95 from `< 96ms` (non-DB smoke baseline) to `170.46ms`.
  3. `GET /api/v1/tickets/:id` fetches full nested `events`, `attachments`, and `getTicketSlaDisplayState()`, and `requireAuth` executes a Prisma DB lookup on every request.

### Recommended Fixes (Prioritized)
1. **High Impact (Fixes `NFR-04` & `NFR-05`):** Implement cursor pagination (e.g., default `limit=25`, max `100`) and slim list projections on `GET /api/v1/tickets` (coordinate API contract with frontend & Engineer B).
2. **Medium Impact:** Add `limit` / selective fields on `GET /api/v1/tickets/:id` events and ensure indexes cover `(organisationId, createdAt DESC)`.
3. **Environment Note:** Re-run `k6` after implementing pagination (and against a clean seeded dataset representing typical org size) to confirm `p(95) < 300ms` at 50 VUs.

---

## 4. Prior Non-DB Local Smoke Baseline (Reference)

Earlier compiled `dist/server.js` smoke benchmark (`200` reqs × `6` endpoints, concurrency `20`, no DB): `1,200 / 1,200` expected responses (`0.00%` error), `405.3–920.0 req/s`, P95 `28.43–95.76 ms`.

## 5. Prior Staging Frontend Lighthouse Summary (Reference)

From [`docs/release/lighthouse-summary.md`](../release/lighthouse-summary.md): Performance `99/100`, Best Practices `100/100`, Accessibility `91/100`, SEO `90/100`.
