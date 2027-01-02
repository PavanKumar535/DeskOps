# DeskOps v2.0.0 – OWASP ZAP & Security Baseline Report

**Scan Date:** 2 January 2027  
**Targets Inspected:**
- Live Staging Backend (passive GET only): `https://deskops-backend-staging.onrender.com` (`/health`, `/ready`, `/health/db`, `/health/worker`, `/openapi.json`, `/docs`)
- Live Staging Frontend (passive GET only): `https://deskops-frontend-staging.onrender.com/`
- Local Compiled Backend: `http://127.0.0.1:5099` (`/health`, `/docs`, `/openapi.json`, `/api/v1/tickets`)
- Repository Source Code & `npm audit --omit=dev` (backend + frontend)

**Scan Configuration & Status:** **PARTIALLY COMPLETED**  
- Automated OWASP ZAP binary (`zap.bat` / `zap.sh` / `zap-baseline.py`) is **not installed** and `Docker Desktop Service` is **stopped**, so an automated ZAP spider/passive scan archive was **not** executed.
- In its place, a **defensive passive HTTP header audit**, **live `npm audit --omit=dev` dependency scan**, and **OWASP Top 10 source-code security review** were performed. No active exploitation or credential stuffing was performed.

---

## 1. Findings Summary by Severity

| Severity | Count | Key Items |
|---|---:|---|
| **Critical** | **1** | `cross-spawn` `7.0.0–7.1.0` command/argument injection advisory in backend dependencies (Windows batch spawning) |
| **High** | **4** | `ws` `8.0.0–8.23.3` DoS advisories (backend + frontend transitive via `engine.io-client`); `mysql2` `<=3.24.6` SQLi advisory (transitive via `prisma` CLI — DeskOps uses PostgreSQL, non-exploitable at runtime); Staging DB/internal hostname leak & outage on `/health/db` (`500`) |
| **Medium** | **3** | Missing frontend CSP / `X-Frame-Options` / `Referrer-Policy` / `Permissions-Policy` headers; `CORS_ORIGIN` defaults to `"*"` with `credentials: true`; `errorHandler.ts` echoes raw `err.message` on `500` responses |
| **Low / Informational** | **2** | Swagger UI route `/docs` permits `'unsafe-inline'` scripts/styles (intentionally route-scoped; ISS-01); `openapi.json` version field still reads `"1.0.0"` |

---

## 2. Detailed Findings & Remediation Recommendations

### 2.1 Dependency Vulnerabilities (`npm audit --omit=dev`)

**Backend (`backend/`):** `4 vulnerabilities (1 critical, 3 high)`
- **`cross-spawn` (`7.0.0 – 7.1.0`) — CRITICAL**
  - Advisories: `GHSA-ghv9-86vm-4v8m`, `GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f` (command/argument injection on Windows).
  - Remediation: Run `npm audit fix` in `backend/` and verify CI passes.
- **`ws` (`8.0.0 – 8.23.3`) — HIGH**
  - Advisories: `GHSA-rx28-c24h-x234`, `GHSA-w7p6-25gg-jppr`, `GHSA-8862-65x6-997w`, `GHSA-25qv-j4h4-x525` (DoS / memory exhaustion).
  - Remediation: Run `npm audit fix` in `backend/` (non-breaking) and re-run Socket.IO / backend tests.
- **`mysql2` (`<=3.24.6`, via `prisma`) — HIGH**
  - Advisory: `GHSA-f763-mv98-7rv9` (MySQL SQL injection under `NO_BACKSLASH_ESCAPES`).
  - Risk Assessment: DeskOps uses **PostgreSQL**, not MySQL; not reachable in DeskOps runtime paths.
  - Remediation: Track Prisma `8.x` upgrade post-release (do not apply `npm audit fix --force` right before release without full testing).

**Frontend (`frontend/`):** `2 vulnerabilities (2 high)`
- **`ws` (`8.0.0 – 8.23.3`, via `engine.io-client`) — HIGH**
  - Advisories: `GHSA-37g9-w4hg-h9qr`, `GHSA-rx28-c24h-x234`, `GHSA-w7p6-25gg-jppr`, `GHSA-8862-65x6-997w`, `GHSA-25qv-j4h4-x525`.
  - Remediation: Run `npm audit fix` in `frontend/` and verify `npm run build` + Playwright E2E.

---

### 2.2 Live HTTP Security Headers Audit

#### Staging Backend (`https://deskops-backend-staging.onrender.com`)
| Header | `/health` & `/openapi.json` | `/docs` | Assessment |
|---|---|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Present | **PASS** |
| `Content-Security-Policy` | `default-src 'self'; ... script-src 'self'; object-src 'none'` | Route-scoped (`'unsafe-inline'`, `https://unpkg.com`) | **PASS** (API strict; `/docs` intentional for Swagger UI) |
| `X-Content-Type-Options` | `nosniff` | `nosniff` | **PASS** |
| `X-Frame-Options` | `SAMEORIGIN` | `SAMEORIGIN` | **PASS** |
| `Cross-Origin-Opener-Policy` | `same-origin` | `same-origin` | **PASS** |
| `Cross-Origin-Resource-Policy` | `same-origin` | `same-origin` | **PASS** |
| `Referrer-Policy` | `no-referrer` | `no-referrer` | **PASS** |
| `X-XSS-Protection` | `0` (modern Helmet default) | `0` | **PASS** |

Local backend (`http://127.0.0.1:5099`) returned identical Helmet security headers on `/health`, `/docs`, `/openapi.json`, and `/api/v1/tickets` (`401`).

#### Staging Frontend (`https://deskops-frontend-staging.onrender.com/`)
| Header | Observed Value | Assessment |
|---|---|---|
| `Strict-Transport-Security` | `max-age=315360000; includeSubdomains; preload` | **PASS** |
| `X-Content-Type-Options` | `nosniff` | **PASS** |
| `Content-Security-Policy` | *(missing)* | **MEDIUM — Add in Render static headers** |
| `X-Frame-Options` | *(missing)* | **MEDIUM — Add `DENY` or `SAMEORIGIN`** |
| `Referrer-Policy` | *(missing)* | **LOW/MEDIUM — Add `strict-origin-when-cross-origin`** |
| `Permissions-Policy` | *(missing)* | **LOW — Restrict unused browser features** |

---

### 2.3 Source-Code & Live Information Disclosure Findings

1. **HIGH — `/health/db` leaks raw Prisma error & internal Render DB hostname (`backend/src/routes/health.routes.ts`)**
   - Observed live on 2 January 2027 against staging: HTTP `500` returned raw internal PostgreSQL host `dpg-dbvvfkflk1mc73c002s0-a` inside the `errors` JSON property.
   - **Remediation:** Log detailed Prisma errors server-side only; return generic `{ status: "error", message: "Database connection failed" }` externally (matching `/ready`).
2. **MEDIUM — Permissive CORS fallback with credentials (`backend/src/app.ts`)**
   - `const corsOrigin = process.env.CORS_ORIGIN || "*";` combined with `credentials: true` allows any origin if `CORS_ORIGIN` is ever unset in an environment.
   - **Remediation:** Fail closed in `NODE_ENV=production` when `CORS_ORIGIN` is unset, or disallow `"*"` when `credentials: true`.
3. **MEDIUM — Global error handler returns raw `err.message` on HTTP 500 (`backend/src/middleware/errorHandler.ts`)**
   - Unhandled runtime exceptions can leak internal implementation details to clients.
   - **Remediation:** Return `"Internal server error"` for `statusCode >= 500` in production while logging the full error server-side.

---

## 3. OWASP Top 10 Defensive Architecture Controls Confirmed

- **Authentication & Session Protection (`auth.ts`):** Bearer JWT verification + DB lookup checking `tokenVersion` revocation on logout across HTTP and Socket.IO.
- **Tenant Isolation (`tenant.ts`):** Rejects mismatched `organisationId` in body, query, and `x-organisation-id` header with `403`; Prisma queries use composite `(id, organisationId)` keys.
- **Access Control (`FR-1.08`):** Verified by `backend/tests/coppergateStoreAccessRule.test.ts` (`12/12` passing) — Store Manager cross-store reads return `404` (cloaked); cross-store closures/creates return `403`.
- **Rate Limiting (`rateLimit.ts`, `auth.routes.ts`):** Shared Redis sliding-window rate limiter with in-memory fallback (`auth-login`: 30/15m, `auth-register`: 5/15m, `auth-invitation`: 30/15m).
- **Secrets Management:** Checked repository; `.env` files are gitignored and no credentials were exposed in reports.

---

## 4. Command to Execute Automated OWASP ZAP Baseline Scan

Once Docker Desktop is running (run against local/staging only — never active-scan production):

```powershell
# Passive baseline scan against local backend API
docker run --rm -v "${PWD}\docs\devops:/zap/wrk/:rw" ghcr.io/zaproxy/zaproxy:stable `
  zap-baseline.py -t http://host.docker.internal:5001 `
  -r zap-backend-baseline.html -J zap-backend-baseline.json

# Passive baseline scan against local frontend
docker run --rm -v "${PWD}\docs\devops:/zap/wrk/:rw" ghcr.io/zaproxy/zaproxy:stable `
  zap-baseline.py -t http://host.docker.internal:5173 `
  -r zap-frontend-baseline.html -J zap-frontend-baseline.json
```
