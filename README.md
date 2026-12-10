# Backend API Starter

Production-ready backend REST API starter template built with Node.js, Express 5, TypeScript, and MongoDB.

---

## Requirements

- **Node.js**: `>= 20.0.0` (Node 22 LTS recommended)
- **npm**: `>= 10.0.0`
- **MongoDB**: Local standalone (port 27017), local replica set via Docker Compose (port 27018), or MongoDB Atlas.

---

## Getting Started

### 1. Clone & Install
```bash
git clone <repo-url> my-project
cd my-project/api
npm install
```

### 2. Configure Environment
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Generate random 32+ character secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3. Start Database
- **Option A (Local Standalone)**: Connect to your existing MongoDB instance on port 27017:
  ```env
  MONGODB_URI=mongodb://localhost:27017/app_db
  ```
- **Option B (Docker Compose Replica Set)**: Start the single-node replica set container on port 27018:
  ```bash
  docker compose up -d
  ```
  Then set in `.env`:
  ```env
  MONGODB_URI=mongodb://localhost:27018/app_db?replicaSet=rs0&directConnection=true
  ```

### 4. Run the API
```bash
# Start in development mode with live reload
npm run dev

# Check health endpoint
curl http://localhost:8080/health
```

---

## Available Scripts

| Command | Purpose |
|---------|---------|
| `npm run dev` | Starts server with live reload using `tsx watch` |
| `npm run build` | Compiles TypeScript into `dist/` |
| `npm start` | Runs the compiled production server (`node dist/server.js`) |
| `npm test` | Runs the Vitest test suite |
| `npm run test:watch` | Runs Vitest in interactive watch mode |
| `npm run test:coverage` | Generates v8 test coverage report |
| `npm run typecheck` | Runs TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Lints `src` and `tests` with ESLint |
| `npm run lint:fix` | Automatically fixes fixable lint errors |

---

## Folder Structure

```text
api/
├── .github/workflows/  # GitHub Actions CI workflow
├── docs/               # Project spec and architectural decisions
├── src/
│   ├── config/         # Environment, database, and OpenAPI registries
│   ├── modules/        # Modular monolith domain features (docs, health, etc.)
│   │   └── <module>/   # Feature module (<module>.route.ts, controller, etc.)
│   ├── utils/          # Shared utilities (error handlers, logger, response helpers, TryError/CatchError)
│   ├── app.ts          # Express app configuration & module router mounting (/api/v1/<name>)
│   └── server.ts       # Server entrypoint and graceful shutdown lifecycle
├── tests/              # Unit and integration test suites
└── docker-compose.yml  # Local MongoDB replica set service
```

---

## Module & Architecture Rules

- **Module Routers**: Each module owns its router (`<module>.route.ts`, exporting `default <Module>Router`) and is imported directly in `app.ts` from `./modules/<module>/<module>.route.js` (no `index.ts` barrel files), mounted under `/api/v1/<name>`.
- **Module Middleware**: Middleware that belongs to one module lives inside that module (e.g. `<module>.middleware.ts`).
- **Shared Middleware**: Middleware shared by several modules lives in the module that owns the concern (for example `authenticate` and `authorize` in `modules/auth/auth.middleware.ts`); generic helpers (validate, rate limit, error handlers) live in `src/utils/`.
- **OpenAPI Documentation**: Dynamic OpenAPI 3.1 specification is served at runtime via `GET /api/v1/docs/openapi.json`.

---

## Architectural Decisions

Detailed architectural and technical decisions are documented in [docs/decisions.md](docs/decisions.md).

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
