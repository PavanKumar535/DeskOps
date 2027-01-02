# DeskOps v2.0.0 – OWASP ZAP & Security Baseline Report

**Scan Date:** 2 January 2027  
**Tool:** `ghcr.io/zaproxy/zaproxy:stable` (`zap-baseline.py`, passive baseline scan via Docker)  
**Targets Scanned:**
- Local Docker Backend API/Docs: `http://host.docker.internal:5001/docs` (`200 OK`, `5` URLs)
- Local Docker Frontend App: `http://127.0.0.1:5173/` (`200 OK`, `9` URLs via `--network container:deskops-frontend`)
- Live Staging Passive Header Audit: `https://deskops-backend-staging.onrender.com` & `https://deskops-frontend-staging.onrender.com`
- Dependency Audit: `npm audit --omit=dev` (backend & frontend)

**Saved ZAP Artifacts:**
- [`docs/devops/zap/zap-backend-baseline.html`](./zap/zap-backend-baseline.html) | [`zap-backend-baseline.json`](./zap/zap-backend-baseline.json)
- [`docs/devops/zap/zap-frontend-baseline.html`](./zap/zap-frontend-baseline.html) | [`zap-frontend-baseline.json`](./zap/zap-frontend-baseline.json)

**Status:** **PASS (Passive ZAP Baseline Scans Completed — `0` High/Fail Findings) / `PARTIAL` on Dependency & Staging Fixes**

---

## 1. Automated OWASP ZAP Scan Results

### 1.1 Backend (`http://host.docker.internal:5001/docs`)
- **Summary:** **`PASS: 61` · `WARN-NEW: 7` · `FAIL-NEW: 0` · `INFO: 0`** (`ZAP_BACKEND_EXIT=2`)
- **Alerts by Severity:**

| Risk (Confidence) | Plugin ID | Alert | Count | Notes / Context |
|---|---:|---|---:|---|
| **Medium (High)** | `10055` | CSP: Wildcard Directive | 1 | Route-scoped `/docs` Swagger UI CSP |
| **Medium (High)** | `10055` | CSP: `script-src` `unsafe-inline` | 1 | Intentional for inline Swagger UI bootstrap on `/docs` only (API routes use strict `script-src 'self'`) |
| **Medium (High)** | `10055` | CSP: `style-src` `unsafe-inline` | 1 | Intentional for `/docs` Swagger UI only |
| **Medium (High)** | `90003` | Sub Resource Integrity Attribute Missing | 3 | External `unpkg.com` Swagger UI CDN assets on `/docs` |
| **Low (Medium)** | `10017` | Cross-Domain JavaScript Source File Inclusion | 2 | External `unpkg.com` Swagger UI scripts on `/docs` |
| **Low (Medium)** | `90004` | Cross-Origin-Embedder-Policy Header Missing or Invalid | 1 | Default Helmet setting |
| **Low (Medium)** | `10063` | Permissions Policy Header Not Set | 1 | Recommended addition on API/docs |
| **Informational** | `10109` | Modern Web Application | 1 | Expected |
| **Informational** | `10049` | Storable and Cacheable Content | 3 | Expected for public docs/404s |

### 1.2 Frontend (`http://127.0.0.1:5173/`, Vite Dev Server)
> Note: An initial scan via `host.docker.internal:5173` received Vite's `403` DNS-rebinding protection page and was discarded. The scan was re-run using `--network container:deskops-frontend` against `http://127.0.0.1:5173/` and verified scanning `9` real `200 OK` URLs.

- **Summary:** **`PASS: 60` · `WARN-NEW: 8` · `FAIL-NEW: 0` · `INFO: 0`** (`ZAP_FRONTEND_EXIT=2`)
- **Alerts by Severity:**

| Risk (Confidence) | Plugin ID | Alert | Count | Status / Remediation |
|---|---:|---|---:|---|
| **Medium (High)** | `10038` | Content Security Policy (CSP) Header Not Set | 3 | Documented for Render static headers once Supabase/WS origins are finalized |
| **Medium (Medium)** | `10020` | Missing Anti-clickjacking Header (`X-Frame-Options`) | 1 | **FIXED in `render.yaml`** (`X-Frame-Options: DENY`) |
| **Low (Medium)** | `90004` | COEP / COOP / CORP Headers Missing or Invalid | 10 | Optional hardening for static hosting |
| **Low (Medium)** | `10063` | Permissions Policy Header Not Set | 5 | **FIXED in `render.yaml`** (`camera=(), microphone=(), geolocation=()`) |
| **Low (Medium)** | `10021` | `X-Content-Type-Options` Header Missing | 5 | **FIXED in `render.yaml`** (`nosniff`) — already set by Render on live staging |
| **Informational** | `10027` | Suspicious Comments (`/@vite/client`) | 1 | Dev-server artifact only; absent in production `dist/` |
| **Informational** | `10109`, `10049` | Modern Web App / Cacheable Content | 8 | Expected |

---

## 2. Security Fixes Applied in This Branch (`chore/devops-v2-release-readiness`)

No changes were made to authentication, JWT, RBAC, or tenant isolation middleware.

| Finding | File Modified | Fix Applied | Verified |
|---|---|---|---|
| **HIGH — `/health/db` leaked raw DB error & internal hostname** (`[REDACTED_RENDER_DB_HOST]` observed on staging HTTP `500`) | `backend/src/routes/health.routes.ts` | Logged error message server-side only; returned generic `{ status: "error", message: "Database connection failed" }` externally | Rebuilt container & `npm test` `190/190` passed |
| **MEDIUM — `errorHandler.ts` returned raw `err.message` on `500`s** | `backend/src/middleware/errorHandler.ts` | Return `"Internal server error"` when `NODE_ENV=production` and `statusCode >= 500` (full error still logged server-side) | Rebuilt container & `npm test` `190/190` passed |
| **MEDIUM — Wildcard `CORS_ORIGIN` paired with `credentials: true`** | `backend/src/app.ts` | Disabled `credentials` when `CORS_ORIGIN === "*"` and denied cross-origin requests if `CORS_ORIGIN` is left as `"*"` in production | Rebuilt container & `npm test` `190/190` passed |
| **MEDIUM — Missing Render static frontend security headers** | `render.yaml` | Added `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()` | Effective on next Render deploy |
| **HIGH — Dev JWT accidentally captured in k6 `summary.json`** | `docs/devops/k6/summary.json` | Redacted `setup_data.token` to `[REDACTED_DEV_JWT]` immediately | Confirmed clean |

---

## 3. Open Security Findings Requiring Follow-Up

### 3.1 Dependency Vulnerabilities (`npm audit --omit=dev`)
- **Resolved via non-breaking `npm audit fix --omit=dev`:**
  - **Backend (`4` -> `2` vulnerabilities; `0` critical):**
    - `cross-spawn` `7.0.6 -> 7.1.2` (**CRITICAL** fixed).
    - `ws` `8.23.1 -> 8.23.4` (**HIGH** fixed).
  - **Frontend (`2` -> `0` vulnerabilities):**
    - `ws` `8.21.3 -> 8.23.4` and `engine.io-client` `6.6.8 -> 6.6.9` (**HIGH** fixed; `npm audit --omit=dev` returns `0` vulnerabilities).
- **Remaining:**
  - **Backend (`2 high`):** `mysql2 <=3.24.6` (transitive under `prisma@7.10.1` CLI). DeskOps uses **PostgreSQL**, not MySQL, so this is not reachable at runtime. Resolving it requires a breaking major upgrade to `prisma@8.0.2` (`npm audit fix --force`), which is deferred to a dedicated Prisma 8 migration task.

### 3.2 Recommended Additional Hardening
1. Add explicit `Content-Security-Policy` to `render.yaml` frontend headers after verifying exact `VITE_API_URL`, Supabase, and Socket.IO (`wss:`) origins on live staging.
2. Add Subresource Integrity (`integrity="..."`) hashes or self-host Swagger UI assets on `/docs` to resolve ZAP alerts `90003` and `10017`.
3. Add `Permissions-Policy` middleware header on backend routes (`helmet` does not emit it by default).
4. Ensure live staging/production Render services are redeployed with the updated `health.routes.ts` and `errorHandler.ts` fixes once merged.
