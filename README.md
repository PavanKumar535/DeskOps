# DeskOps – Service Desk Platform with an SLA Engine

DeskOps is a multi-tenant facilities and maintenance service desk platform built with Node.js, Express, TypeScript, Prisma, PostgreSQL, Redis/BullMQ, Socket.io, and React.

It allows organisations (facilities management companies and retail groups) to manage properties, units, residents, technicians, and maintenance tickets with strict cross-tenant isolation, role-based store permissions, audit timelines, and real-time updates.

---

## Key Features

- **Multi-Tenant Architecture (NFR-01):** Strict organisation-level data isolation enforced via JWT authentication, Express `tenantMiddleware`, and Prisma queries across multiple organisations.
- **End-to-End Ticket Lifecycle:** Validated state machine (`NEW → TRIAGED → ASSIGNED → IN_PROGRESS ↔ ON_HOLD → RESOLVED → CLOSED → REOPENED`) with configurable reopening windows and optimistic concurrency control on ticket assignment.
- **Role-Based & Store-Level Access Control (FR-1.08):** Coppergate Retail Services business rules ensuring Store Managers (`STAFF`) can only view and close tickets for their assigned physical store, while Head Office (`ORG_ADMIN`) retains organisation-wide visibility.
- **Chronological Audit Trail & Comments:** Records every ticket transition and supports both `PUBLIC` comments and staff-only `INTERNAL` notes.
- **Duplicate Ticket Merge (CR-1):** Merges duplicate tickets atomically into an original ticket, transferring comments and watchers while closing the duplicate.
- **Attachments & Background Thumbnail Worker:** Pre-signed Supabase Storage uploads paired with a Redis/BullMQ worker (`thumbnail.worker.ts`) using `sharp` to generate WebP thumbnails with stall detection and idempotent retries.
- **Real-Time Updates & Inbound Email:** Live Socket.io notifications scoped to tenant/staff rooms and an inbound email webhook for creating or replying to tickets.
- **Interactive API Documentation:** OpenAPI 3.0 specification and Swagger UI served at `/docs` and `/openapi.json`.

---

## Tech Stack

- **Backend:** Node.js 22, Express 5, TypeScript, Prisma 7, PostgreSQL 16, Redis 7, BullMQ, Socket.io, Zod, Helmet
- **Frontend:** React 19, TypeScript, Vite, Playwright (E2E)
- **Infrastructure & CI:** Docker, Docker Compose, GitHub Actions, Render (Staging)

---

## Project Structure

```text
DeskOps/
├── backend/              # Express API, Prisma schema & migrations, BullMQ worker, Vitest suite
├── frontend/             # React + Vite web UI and Playwright E2E tests
├── docs/                 # Technical design, CR-1 estimate, release reports, demo & presentation guides
├── .github/workflows/    # GitHub Actions CI pipeline
├── docker-compose.yml    # Local PostgreSQL, Redis, backend, and frontend containers
└── render.yaml           # Staging deployment configuration
```

---

## Prerequisites

- **Node.js** 20+ (22 recommended) and **npm**
- **Docker Desktop** (for running PostgreSQL 16 and Redis 7 via Docker Compose), or local PostgreSQL & Redis instances

---

## Environment Configuration

Copy the example environment templates and fill in your local values (never commit real `.env` files or secrets):

- **Backend:** Copy `backend/.env.example` to `backend/.env`
  - `PORT` (default `5000`; Docker Compose maps host `5001` → container `5000`)
  - `DATABASE_URL` (PostgreSQL connection string)
  - `JWT_SECRET` (random signing secret)
  - `CORS_ORIGIN` (e.g. `http://localhost:5173`)
  - `REDIS_URL` (optional for basic API routes; required for background thumbnail worker, e.g. `redis://localhost:6379`)
  - Optional integrations: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_BUCKET`, `INBOUND_EMAIL_WEBHOOK_SECRETS`
- **Frontend:** Copy `frontend/.env.example` to `frontend/.env`
  - `VITE_API_URL` (`http://localhost:5001` for Docker Compose or matching backend port)
  - Optional attachment upload keys: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`

---

## How to Run Locally

### Option 1: Docker Compose (Recommended)

1. Start PostgreSQL, Redis, backend, and frontend containers:
   ```bash
   docker compose up --build
   ```
2. In another terminal, apply database migrations and seed sample multi-tenant data:
   ```bash
   cd backend
   npx prisma migrate deploy
   npm run seed
   ```
3. Open the application:
   - **Frontend UI:** `http://localhost:5173`
   - **Backend API & Swagger Docs:** `http://localhost:5001/docs`
   - **Health Check:** `http://localhost:5001/health`

---

### Option 2: Run Services Directly with Node.js

1. **Start PostgreSQL and Redis** (for example, using Docker only for dependencies):
   ```bash
   docker compose up -d postgres redis
   ```

2. **Install dependencies, generate Prisma client, migrate, and seed the database:**
   ```bash
   cd backend
   npm install
   npm run db:generate
   npm run db:migrate:deploy
   npm run seed
   ```

3. **Start the Backend API** (from `backend/`):
   ```bash
   npm run dev
   ```
   *(If `frontend/.env` points to `http://localhost:5001`, set `PORT=5001` in `backend/.env` or your shell.)*

4. **(Optional) Start the Background Thumbnail Worker** (in a separate terminal from `backend/`, requires Redis):
   ```bash
   npx tsx src/workers/thumbnail.worker.ts
   ```

5. **Install dependencies and start the Frontend UI** (in a separate terminal from `frontend/`):
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

---

## Running Tests & Builds

### Backend Build & Tests
```bash
cd backend
npm run build
npm test
```

### Frontend Lint, Build & E2E Tests
```bash
cd frontend
npm run lint
npm run build
npm run test:e2e
```

---

## Health & API Documentation Endpoints

- `GET /health` – API liveness probe
- `GET /ready` – Database readiness probe
- `GET /health/db` – PostgreSQL connection check
- `GET /docs` – Interactive Swagger UI documentation
- `GET /openapi.json` – Machine-readable OpenAPI 3.0 specification
