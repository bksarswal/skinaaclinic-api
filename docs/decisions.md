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

### Branching
- **Decision**:
  - Branch promotion flow is `feat/*`, `fix/*`, `chore/*` → `dev` → `staging` → `main`.
  - All feature, fix, and chore branches are created from `dev` (never from `main`).
  - No direct pushes to `dev`, `staging`, or `main`; all changes enter via pull requests.
  - Merge method is **merge commit** (no squash) so one commit per task is preserved.
- **Context**: Keeps environment promotion traceable (`dev` integration → `staging` UAT → `main` production) while preserving task-level commit history.
