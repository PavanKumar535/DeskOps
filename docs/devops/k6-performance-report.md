# DeskOps v2.0.0 – k6 Performance Test Report

**Date:** 2 January 2027  
**Target Environment:** Local compiled backend (`backend/dist/server.js`, `http://127.0.0.1:5099`)  
**Status:** **PARTIALLY COMPLETED (k6 Script Ready + Real Non-DB Local Smoke Benchmark Executed; Full 50-VU DB-Backed k6 Run Pending)**  

---

## 1. Execution Status & Environment Constraints

| Requirement | Status | Reason / Evidence |
|---|---|---|
| **k6 Script Created** | **COMPLETED** | [`docs/devops/k6/deskops-load-test.js`](./k6/deskops-load-test.js) covering login, `/health`, `/api/v1/organisation`, `/api/v1/tickets`, `/api/v1/tickets/:id`, `/api/v1/tickets/:id/events` with NFR-05 thresholds (`p(95) < 300ms` at 50 VUs, error rate `< 1%`) |
| **Full k6 Binary Run (50 VUs, DB-backed)** | **BLOCKED** | `k6` CLI is not installed on this workstation, `Docker Desktop Service` is stopped (no local PostgreSQL/Redis), and staging PostgreSQL is unreachable (`503 /ready`). Shared staging/production was deliberately **not** load-tested. |
| **Local HTTP Smoke Benchmark (Non-DB Endpoints)** | **COMPLETED** | Executed 1,200 real HTTP requests (200 per endpoint, concurrency 20) via Node.js `fetch` against compiled `dist/server.js` |

No k6 metrics were fabricated. The table below reports only actual measured HTTP latency and throughput from the local smoke benchmark.

---

## 2. Actual Measured Results (Local Node.js Smoke Benchmark)

- **Target:** `http://127.0.0.1:5099` (`NODE_ENV=production`, `REDIS_URL=""`)
- **Profile:** 200 requests per endpoint at concurrency `20` (1,200 total requests)
- **Important Scope Note:** These endpoints exercise Express routing, Helmet middleware, OpenAPI serialization, worker health JSON reporting, and `requireAuth` 401 rejection **without** PostgreSQL query execution. DB-backed latency must be re-measured with `k6` once PostgreSQL and Redis are running.

| Endpoint | Expected HTTP | Total Requests | Errors | Error Rate | Throughput (req/s) | Avg (ms) | P90 (ms) | P95 (ms) | Max (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `GET /health` | `200` | 200 | 0 | 0.00% | 405.3 | 48.01 | 89.89 | 95.76 | 112.23 |
| `GET /health/worker` | `200` | 200 | 0 | 0.00% | 634.2 | 30.15 | 43.62 | 50.47 | 58.15 |
| `GET /openapi.json` | `200` | 200 | 0 | 0.00% | 419.0 | 45.67 | 61.10 | 69.86 | 76.19 |
| `GET /docs` | `200` | 200 | 0 | 0.00% | 467.7 | 40.37 | 51.00 | 54.02 | 58.73 |
| `GET /api/v1/organisation` *(unauth guard)* | `401` | 200 | 0 | 0.00% | 816.8 | 23.58 | 32.59 | 33.94 | 35.02 |
| `GET /api/v1/tickets` *(unauth guard)* | `401` | 200 | 0 | 0.00% | 920.0 | 21.26 | 27.19 | 28.43 | 33.42 |

**Aggregate (Non-DB Local Smoke):**
- Total requests: **1,200**
- Unexpected status / transport failures: **0** (**0.00%** error rate)
- All measured P95 values (`28.43 ms` – `95.76 ms`) are well below the NFR-05 target (`300 ms`), though DB-backed endpoints still require full `k6` validation.

---

## 3. k6 Script Configuration (`docs/devops/k6/deskops-load-test.js`)

- **Stages:**
  - `15s` ramp to `10` VUs (warm-up)
  - `30s` ramp to `50` VUs (NFR-05 load target)
  - `30s` sustained at `50` VUs
  - `15s` ramp down to `0` VUs
- **Thresholds:**
  - `http_req_failed`: `rate<0.01`
  - `deskops_api_errors`: `rate<0.01`
  - `deskops_ticket_list_duration_ms`: `p(95)<300`
  - `deskops_ticket_detail_duration_ms`: `p(95)<300`
  - `deskops_org_duration_ms`: `p(95)<300`
  - `deskops_health_duration_ms`: `p(95)<150`
- **Setup:** Logs in once via `POST /api/v1/auth/login` using supplied test credentials (`TEST_EMAIL` / `TEST_PASSWORD`) to avoid triggering the 30-req/15-min login rate limiter during load generation.

---

## 4. Prior Staging Frontend Lighthouse Evidence (Reference)

From existing Phase 1 staging audit ([`docs/release/lighthouse-summary.md`](../release/lighthouse-summary.md)):
- **Performance:** `99 / 100` (FCP `1.2 s`, LCP `1.6 s`, TBT `40 ms`, CLS `0.002`)
- **Best Practices:** `100 / 100`
- **Accessibility:** `91 / 100`
- **SEO:** `90 / 100`

---

## 5. Commands to Execute Full 50-VU k6 Run

```powershell
# 1. Install k6 (if not already installed)
winget install GrafanaLabs.k6

# 2. Start local DeskOps stack via Docker Compose
docker compose up -d --build

# 3. Seed sample accounts (run once if empty)
docker compose exec backend npm run seed

# 4. Run k6 against local API (never against production)
k6 run `
  -e BASE_URL=http://localhost:5001 `
  -e TEST_EMAIL=admin@acme.com `
  -e TEST_PASSWORD=Password123! `
  --summary-export=docs/devops/k6/summary.json `
  docs/devops/k6/deskops-load-test.js
```

Replace Section 2 (or add Section 2.1) with the exported `summary.json` metrics once executed.
