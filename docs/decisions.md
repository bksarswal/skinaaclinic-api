# Architecture & Technical Decisions

This document records architectural, technical, and operational decisions agreed upon for the api repo (`api/`) backend.

---

## Template decisions (do not edit per project)

### 1. Package Manager: npm
- **Decision**: Use `npm` as the exclusive package manager. Do not use `pnpm` or add a `packageManager` field.
- **Context**: Standardizes developer workflows and CI execution using standard Node.js/npm commands.

---

### 2. TypeScript Version: Pinned to 5.x
- **Decision**: TypeScript is pinned to `^5.9` in `devDependencies` because `typescript-eslint` (v8) does not support TypeScript 7 yet. Revisit when official support is released.
- **Context**: `typescript-eslint` has a peer dependency constraint of `typescript@">=4.8.4 <6.1.0"`. Pinning ensures reliable AST analysis and type-aware lint rules without requiring `--legacy-peer-deps`.

---

### 3. HTTP Framework: Express 5
- **Decision**: Express 5 is used as the web framework.
- **Context**: Express 5 makes `req.query` a read-only getter. Validation middleware must never attempt to mutate or reassign `req.query`; validated request data must be stored separately (for example in `res.locals`).

---

### 4. Schema Validation: Zod 4
- **Decision**: Use Zod 4 (`zod@^4`) for runtime environment variable validation, request payloads, and API contracts.
- **Context**: Used alongside `@asteasolutions/zod-to-openapi` to generate OpenAPI 3.1 documentation directly from validation schemas.

---

### 5. API Versioning & Route Organization
- **Decision**: 
  - The health check endpoint `/health` stays at the root URL (`GET /health`) for infrastructure and load balancer probes.
  - All feature and domain routes are mounted under `/api/v1` (for example `/api/v1/docs`, `/api/v1/auth/login`).
  - Each module owns its router (`<module>.route.ts`, `const XRouter = Router(); ... export default XRouter;`) and is imported directly in `app.ts` from `./modules/<name>/<name>.route.js` (no `index.ts`, no barrel files) and mounted under `/api/v1/<name>`.
  - Middleware that belongs to one module lives inside that module (e.g. `<module>.middleware.ts`).
  - Middleware shared by several modules lives in the module that owns the concern (for example `authenticate` and `authorize` in `modules/auth/auth.middleware.ts`); generic helpers (validate, rate limit, error handlers) live in `src/utils/`.
- **Context**: Clean versioning separation while maintaining a predictable root endpoint for health monitors and eliminating unnecessary router indirection.

---

### 6. Local MongoDB & Replica Set Strategy
- **Decision**:
  - Local MongoDB standalone (port 27017) is supported for initial development.
  - An optional single-node MongoDB replica set (`rs0`) is provided via `docker-compose.yml` published on port 27018 (to prevent conflicts with any pre-existing local MongoDB on 27017).
  - Multi-document transactions require a replica set, so the local Docker setup runs one.
  - `MONGODB_URI` is designed to work seamlessly with local standalone, local replica set, or MongoDB Atlas clusters.

---

### 7. OpenAPI Documentation Convention
- **Decision**:
  - For every future module, all request and response schemas must be defined in `<feature>.validation.ts` using Zod.
  - Each route must be registered with the central OpenAPI registry (`openApiRegistry.registerPath`) directly next to its route definition in `<feature>.route.ts`.
  - The OpenAPI 3.1 specification is served dynamically at `GET /api/v1/docs/openapi.json`.
  - Frontend generates types directly from the running backend endpoint via `npm run api:types`. No static `openapi.json` file is committed or generated on disk.

---

### 8. Logging, Error Handling & Response Contracts
- **Decision**:
  - Structured logging with `pino` (log level from `LOG_LEVEL`), using `pino-pretty` only when `NODE_ENV === 'development'`.
  - Request logging via `pino-http` with automatic redaction of `authorization` and `cookie` headers.
  - Uniform success response shape via `sendSuccess` (`{ success: true, message, data? }`).
  - Error handling pattern: services throw errors using `TryError(message, statusCode, code?, details?)`, and controllers catch and return `CatchError(err, res)` (`{ success: false, message, code, errors? }`). Central error handler also delegates to `CatchError` without leaking internal stack traces to clients.
  - `CatchError` masks only generic 500 messages with `prodMessage` when `NODE_ENV === 'production'`; deliberate 4xx/503 keep their message; `TryError` accepts optional `code` (defaults from status) and `details` (sent as `errors`).

---

## Project decisions

### 9. Sprint 1: RBAC Matrix Scope & Live Role Authorization
- **Decision**:
  - The RBAC permission matrix in Sprint 1 defines permissions only for Sprint 1 resources (`staff`, `leaves`, `audit`). Each subsequent sprint appends its own resource rows.
  - `authorize` middleware loads the staff member's live `role` and `isActive` / `deletedAt` status from MongoDB via `StaffService` on every protected request rather than trusting the `role` claim inside the JWT.
- **Context**: Prevents stale permissions after a role change, deactivation, or soft delete while keeping module boundaries clean (`auth` calls `StaffService`, never `Staff` model directly).

---

### 10. Sprint 1: Authentication Cookies, Bearer Support & Logout
- **Decision**:
  - Login and refresh issue `accessToken` and `refreshToken` as `httpOnly` cookies (`secure: true` in production, `sameSite` configurable via `COOKIE_SAMESITE` defaulting to `'lax'`, and `refreshToken` cookie `path` restricted to `/api/v1/auth`). Tokens are not returned in JSON response bodies.
  - `authenticate` accepts the access token from either the `accessToken` cookie or the `Authorization: Bearer <token>` header.
  - Refresh tokens are stored hashed (SHA-256) in MongoDB and rotated on every `/api/v1/auth/refresh` call.
  - `POST /api/v1/auth/logout` revokes the session using the `refreshToken` (from cookie or body) and clears auth cookies, even when the `accessToken` has expired.
- **Context**: Supports browser clients (`withCredentials: true`) securely while remaining testable and ergonomic for API clients.

---

### 11. Sprint 1: Password Policy & Reset Flows
- **Decision**:
  - Staff accounts created by an admin start with an admin-provided temporary password, `mustChangePassword: true`, and enforced minimum password length.
  - `POST /api/v1/staff/:id/reset-password` (`OWNER` / `ADMIN`, subject to role-management rules) sets a new temporary password, marks `mustChangePassword: true`, and revokes active refresh tokens.
  - `POST /api/v1/auth/forgot-password` generates a single-use expiring reset token and logs the reset link in `development` mode only (no email/SMS provider in Sprint 1).
- **Context**: Gives the clinic immediate admin-assisted onboarding and recovery without waiting for Sprint 6 notification channels.

---

### 12. Sprint 1: Staff Roles, Doctor Profile, Field Visibility & Soft Delete
- **Decision**:
  - `doctorProfile` is required when `role === 'DOCTOR'` and optional for `OWNER` / `ADMIN`; having a `doctorProfile` identifies a practicing doctor.
  - Role hierarchy: only `OWNER` can create, update, deactivate, delete, or reset passwords for `OWNER` / `ADMIN` accounts; `ADMIN` manages `RECEPTIONIST`, `DOCTOR`, `TELECALLER`, and `ACCOUNTANT` and cannot assign `OWNER` or `ADMIN`. The last active `OWNER` can never be deleted, deactivated, or demoted.
  - `employeeCode` is omitted for now.
  - Staff list visibility: `OWNER` and `ADMIN` receive full staff fields; `RECEPTIONIST`, `TELECALLER`, and `DOCTOR` receive practicing doctors only with limited fields (`name`, `specialization`, `shifts`); `ACCOUNTANT` has no staff access in Sprint 1 (deferred to Sprint 5).
  - Soft delete sets `deletedAt`; unique indexes on `email` and `phone` are partial unique indexes (`deletedAt: null`) so email/phone can be reused after soft delete.
  - Password length is enforced between 8 and 72 characters (matching bcrypt's 72-byte limit).
- **Context**: Enforces least privilege at the API layer and avoids permanent lockouts or reuse blockers on staff turnover.

---

### 13. Sprint 1: Leaves (IST Date Strings & Direct Approval)
- **Decision**:
  - Full-day leave dates are stored as IST `'YYYY-MM-DD'` strings (never UTC `Date` objects), with optional `'HH:mm'` start/end times for half-day or custom-window leaves.
  - Only `OWNER` and `ADMIN` create and cancel leaves; leaves are created directly as `APPROVED` (no `PENDING` approval workflow). `DOCTOR` can read their own leaves only.
- **Context**: Prevents timezone-shift bugs across UTC/IST boundaries when matching doctor availability in Sprint 3.

---

### 14. Sprint 1: Phone Normalization & Replica Set Test Environment
- **Decision**:
  - All Indian mobile numbers are normalized to `+91` + 10 digits (`+91XXXXXXXXXX`) via a shared utility before validation/storage.
  - Automated integration tests run against an in-memory MongoDB replica set (`mongodb-memory-server`) so multi-document transactions and partial unique indexes are tested realistically without external DB dependencies.
- **Context**: Matches Principle 10 and Data Integrity transaction requirements in `docs/master-prompt.md`.

---

### 15. Sprint 1: Env-Driven Trust Proxy
- **Decision**: Express `trust proxy` is configured in `app.ts` from `TRUST_PROXY` in `env.ts`, defaulting to `false` (off) and accepting `'false'`, `'true'`, a hop count integer (e.g. `1`), or a proxy IP/subnet string (e.g. `'loopback'`). `TRUST_PROXY=true` is unsafe in production; use an explicit hop count or proxy IP/subnet.
- **Context**: Prevents spoofed `X-Forwarded-For` headers when exposed directly while allowing accurate client IPs for rate limiting and audit logs behind a reverse proxy.

---

### 16. Sprint 1: Audit Failure Semantics
- **Decision**:
  - Audit writes performed inside a MongoDB transaction (`AuditService.record(..., { session })`) must fail and abort the enclosing operation if the audit write fails.
  - Standalone non-transactional audit writes (such as `AUTH_LOGIN_FAILURE`) use `AuditService.recordSafe(...)`, which catches errors, logs them via `logger`, and never breaks the HTTP request.
- **Context**: Security-sensitive state mutations require atomic audit trails, while failed login attempts must still return proper auth responses even if audit persistence hits a transient error.

---

### 17. Sprint 1: Staff `sessionsValidAfter` Session Invalidation Boundary
- **Decision**:
  - `Staff` stores `sessionsValidAfter: Date` (defaulting to creation time). `StaffService` updates `sessionsValidAfter` inside the transaction on role change, deactivation, soft delete, own password change, and admin password reset. `Staff` has no dependency on `auth`.
  - Refresh tokens are compared against `sessionsValidAfter` using `refresh_tokens.createdAt` (millisecond precision), not JWT `iat` (second precision).
  - Access tokens rely on live DB checks via `StaffService` for `role`, `isActive`, and `deletedAt` on every authenticated request.
- **Context**: Keeps module boundaries clean (`staff` never imports `auth`), avoids JWT second-truncation edge cases, and guarantees immediate revocation on privilege or status changes.

---

### 18. Sprint 1: Last-Owner Concurrency Guard (`concurrencyVersion`), Token Pinning & Refresh Grace Window
- **Decision**:
  - `Staff` includes an internal `concurrencyVersion` (`select: false`, never serialized in API responses) incremented on another active `OWNER` inside `assertNotLastOwner` transactions to trigger MongoDB WiredTiger write conflicts and prevent snapshot-isolation write skew when two `OWNER`s are concurrently deleted, deactivated, or demoted.
  - Access and refresh JWTs pin `HS256`, use distinct secrets (`JWT_ACCESS_SECRET` vs `JWT_REFRESH_SECRET`), and include an explicit `type` claim (`'access'` vs `'refresh'`).
  - Refresh rotation enforces a 10-second grace window: replaying a `'ROTATED'` token within 10 seconds returns `401` (`REFRESH_TOKEN_ROTATED`) without revoking the session family; reuse outside the grace window (or of an already-revoked family) revokes the entire family and logs `TOKEN_REUSE_DETECTED`.
  - `changePassword` revokes all existing sessions for the user and issues a fresh session token pair so the current client stays authenticated with `mustChangePassword: false`.
- **Context**: Prevents concurrent last-owner lockouts, algorithm/token-type confusion, and false-positive family revocations on concurrent browser tab refreshes.

---

### 19. Sprint 1: CSRF Custom Header, SameSite Production Constraint & Clinic IP Rate Limits
- **Decision**:
  - All `POST`, `PATCH`, `PUT`, and `DELETE` requests require `X-Requested-With: XMLHttpRequest` (enforced by `requireCustomCsrfHeader` in `src/utils/csrf.ts`), because browsers do not send custom headers on cross-origin HTML `<form>` submissions and CORS blocks arbitrary cross-origin custom headers from unapproved origins.
  - Only two unauthenticated pre-session routes are exempt:
    1. `POST /api/v1/auth/login` — establishes a new session rather than acting on an existing victim cookie, and allows direct API/tool login without a prior session.
    2. `POST /api/v1/auth/forgot-password` — unauthenticated, cookie-less acknowledgement endpoint that reveals no account state.
  - `POST /api/v1/auth/reset-password` is **not** exempt because it mutates account credentials and invalidates sessions; requiring `X-Requested-With: XMLHttpRequest` blocks cross-site form auto-submission of leaked reset links.
  - `COOKIE_SAMESITE=none` is **not supported in Phase 1 production** (enforced in `env.ts`), because frontend and API run on same-site origins (`lax` / `strict`).
  - Auth rate limits account for 10–15 clinic staff sharing one NAT public IP: `loginRateLimiter` allows 20 failed attempts per 15 minutes per IP with `skipSuccessfulRequests: true` (normal logins do not consume the quota); `refreshRateLimiter` allows 120 requests per 15 minutes per IP; `passwordRecoveryRateLimiter` allows 15 requests per 15 minutes per IP.
- **Context**: Protects cookie-based auth against CSRF without blocking legitimate shared-IP clinic traffic.
