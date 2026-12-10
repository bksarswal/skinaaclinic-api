# Skinaa Clinic ERP — Backend API

Backend REST API for Skinaa Clinic ERP built with Node.js, Express 5, TypeScript, and MongoDB (Replica Set).

---

## Requirements

- **Node.js**: `>= 20.0.0` (Node 22 LTS recommended)
- **npm**: `>= 10.0.0`
- **MongoDB**: Replica set (required for multi-document transactions). Local Docker Compose replica set on port `27018` is included.

---

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Start MongoDB Replica Set
Start the single-node replica set (`rs0`) via Docker Compose on port `27018`:
```bash
docker compose up -d
```

### 3. Configure Environment
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Set `MONGODB_URI` to the Docker replica set and generate 32+ character secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`:
```env
MONGODB_URI=mongodb://localhost:27018/skinaa_clinic?replicaSet=rs0&directConnection=true
```
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Fill in `SEED_OWNER_NAME`, `SEED_OWNER_EMAIL`, `SEED_OWNER_PHONE`, and `SEED_OWNER_PASSWORD` in `.env` for initial owner seeding (these variables are optional for server startup).

### 4. Seed the Initial Owner
```bash
npm run seed:owner
```
This script is idempotent: if an active `OWNER` already exists, it exits cleanly without changes. Otherwise, it creates the `OWNER` with `mustChangePassword: true` and writes an `OWNER_SEEDED` audit record inside a transaction.

### 5. Run the API
```bash
# Development mode with live reload
npm run dev

# Health check
curl http://localhost:8080/health
```

---

## Auth Model & Security

- **Tokens & Cookies**:
  - Login, refresh, and change-password issue `accessToken` (`Path=/`) and `refreshToken` (`Path=/api/v1/auth`) as `httpOnly` cookies (`SameSite` via `COOKIE_SAMESITE`, `Secure` in production). Tokens are never returned in JSON bodies.
  - Protected routes accept either the `accessToken` cookie or `Authorization: Bearer <token>`.
  - `authorize` loads the live role, `isActive`, and `deletedAt` from MongoDB on every request.
  - Accounts with `mustChangePassword: true` are restricted to `GET /api/v1/auth/me`, `POST /api/v1/auth/change-password`, and `POST /api/v1/auth/logout`.
  - Refresh tokens rotate on use with a 10-second grace window; reuse outside the grace window revokes the entire token family.
- **CSRF Protection**:
  - All `POST`, `PATCH`, `PUT`, and `DELETE` requests require the custom header `X-Requested-With: XMLHttpRequest`, except the pre-session endpoints `POST /api/v1/auth/login` and `POST /api/v1/auth/forgot-password`.
- **Rate Limiting**:
  - Global limiter (`1000` / 15 min per IP), login limiter (`20` failed attempts / 15 min per IP, skipping `2xx`), refresh limiter (`120` / 15 min per IP), and password recovery limiter (`15` / 15 min per IP).

---

## Roles (Sprint 1 Scope)

| Role | Access Summary |
|------|----------------|
| `OWNER` | Full staff, leave, and audit access; exclusively manages `OWNER` and `ADMIN` accounts |
| `ADMIN` | Full staff, leave, and audit access for `RECEPTIONIST`, `DOCTOR`, `TELECALLER`, `ACCOUNTANT` |
| `RECEPTIONIST` | Reads practicing doctors list with limited fields (`id`, `fullName`, `specialization`, `shifts`) |
| `DOCTOR` | Reads limited doctors list and own leaves only |
| `TELECALLER` | Reads practicing doctors list with limited fields (`id`, `fullName`, `specialization`, `shifts`) |
| `ACCOUNTANT` | Authenticated access to `/auth/*` self-service only in Sprint 1 (billing arrives in Sprint 5) |

---

## Sprint 1 Endpoints

| Method | Path | Auth / Permission | Purpose |
|--------|------|-------------------|---------|
| `GET` | `/health` | Public | Server & MongoDB health check |
| `GET` | `/api/v1/docs/openapi.json` | Public | Dynamic OpenAPI 3.1 specification |
| `POST` | `/api/v1/auth/login` | Public (rate limited) | Login & set auth cookies |
| `POST` | `/api/v1/auth/refresh` | Refresh cookie + CSRF | Rotate refresh token & cookies |
| `POST` | `/api/v1/auth/logout` | Refresh cookie + CSRF | Revoke session family & clear cookies |
| `POST` | `/api/v1/auth/forgot-password` | Public (rate limited) | Initiate password reset |
| `POST` | `/api/v1/auth/reset-password` | Rate limited + CSRF | Redeem single-use reset token |
| `POST` | `/api/v1/auth/change-password` | `authenticate` + CSRF | Change own password & rotate session |
| `GET` | `/api/v1/auth/me` | `authenticate` | Get current user & permissions |
| `POST` | `/api/v1/staff` | `staff:create` | Create staff with temporary password |
| `GET` | `/api/v1/staff` | `staff:read` | List staff (role-projected) |
| `GET` | `/api/v1/staff/:id` | `staff:read` | Get staff member by ID (role-projected) |
| `PATCH` | `/api/v1/staff/:id` | `staff:update` (+ `change_role`) | Update staff profile, role, or status |
| `DELETE` | `/api/v1/staff/:id` | `staff:delete` | Soft-delete staff member |
| `PUT` | `/api/v1/staff/:id/shifts` | `staff:manage_shifts` | Replace weekly IST shifts |
| `POST` | `/api/v1/staff/:id/reset-password` | `staff:reset_password` | Admin reset temporary password |
| `POST` | `/api/v1/staff/:id/leaves` | `leaves:create` | Create approved IST leave |
| `GET` | `/api/v1/staff/:id/leaves` | `leaves:read` | List staff leaves (`DOCTOR` own only) |
| `PATCH` | `/api/v1/staff/:id/leaves/:leaveId/cancel` | `leaves:cancel` | Cancel approved leave |
| `GET` | `/api/v1/audit` | `audit:read` | Query append-only audit logs |

---

## Available Scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | Starts server with live reload using `tsx watch` |
| `npm run build` | Compiles TypeScript into `dist/` |
| `npm start` | Runs the compiled production server (`node dist/server.js`) |
| `npm run seed:owner` | Idempotently seeds the initial `OWNER` account |
| `npm test` | Runs the Vitest test suite |
| `npm run test:watch` | Runs Vitest in interactive watch mode |
| `npm run test:coverage` | Generates v8 test coverage report |
| `npm run typecheck` | Runs TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Lints `src` and `tests` with ESLint |
| `npm run lint:fix` | Automatically fixes fixable lint errors |

---

## Architectural Decisions

Detailed architectural and technical decisions are documented in [docs/decisions.md](docs/decisions.md).
<<<<<<< HEAD
=======

---

## Branches and environments

Branch flow: `feat/*`, `fix/*`, `chore/*` (created from `dev`) → `dev` → `staging` → `main` via pull requests (merge commit, no squash). Direct pushes to `dev`, `staging`, and `main` are prohibited.

| Branch | Environment | Notes |
|--------|-------------|-------|
| `dev` | Integration | Active feature integration; uses its own database, `.env`, and secrets |
| `staging` | UAT | User acceptance testing with fake/test data only; uses its own database, `.env`, and secrets |
| `main` | Production | Live production environment; uses its own database, `.env`, and secrets |

---

## Starting a new project with this template

1. On GitHub click **Use this template** to create the new repository, then clone it. Create the matching repository from the sibling template too (the api and web templates are used together; keep the project name and the branch names the same in both).
2. Copy `.env.example` to `.env` and fill in real values. Never commit `.env`.
3. Rename the project: the `name` in `package.json` and the title in this README.
4. Run `npm ci`.
5. Fill in Part B of `docs/master-prompt.md` (project vision, stack, principles, roadmap). Use the same sprint numbers and module names as the sibling repo's `docs/master-prompt.md`.
6. Paste Part C of `docs/master-prompt.md` as the first message to Antigravity, opened in this repo.
7. After the first module is built, run these in this repo; each must print nothing:
   ```bash
   git grep -n -E "\} (catch|else|finally)" -- src
   git grep -n -E " +$" -- src
   git grep -n "index.js'" -- src
   ```
   Then compare the new module with the existing ones by eye. If it looks different, tell Antigravity: "Re-read the Code Style section of AGENTS.md and make this module look exactly like the existing ones."
>>>>>>> dev
