# AGENTS.md - api (Backend)

Project spec: `docs/master-prompt.md`. This directory contains the BACKEND only. The frontend lives in `web`.

## Working Rules

- Build ONE sprint at a time, ONE small task at a time. Stop after each task and wait for my review.
- For a new sprint, give the plan first (architecture, schema, APIs, user stories, task order). Write no code until I approve.
- If a requirement is unclear or a decision is risky, ask before assuming.
- Never commit secrets. Only `.env.example` is committed.
- Create feature branches from dev. Never push to dev, staging or main; open a pull request. Branch flow: feat/fix/chore -> dev -> staging -> main.

---

## General Rules

- Use TypeScript only (strict). No `any` without a comment explaining why.
- Use ES Modules (`import/export`). Relative imports include the `.js` extension.
- Use npm as the package manager.
- Follow clean architecture and a modular structure.
- Keep code simple, readable, and production-ready.
- Avoid unnecessary abstractions and over-engineering.

## Backend Stack

Node.js, Express.js, TypeScript, MongoDB (replica set), Mongoose, Zod, JWT, Bcrypt.

## Dependencies

- Ask before adding any new dependency.
- Pre-approved for project setup only: eslint, vitest (testing), pino (logging), helmet, cors, express-rate-limit, dotenv, jsonwebtoken, bcrypt, zod, mongoose, express, and a Zod-to-OpenAPI package (propose the exact one before installing).

---

## Architecture

- Modular monolith: one Express app, one folder per feature under `src/modules/<name>/`. No microservices, no API gateway.
- Each module owns its router (`<module>.route.ts`) and is mounted in `app.ts` under `/api/v1/<name>`.
- Middleware that belongs to one module lives inside that module (e.g. `<module>.middleware.ts`).
- Middleware shared by several modules lives in the module that owns the concern (for example `authenticate` and `authorize` in `modules/auth/auth.middleware.ts`); generic helpers (validate, rate limit, error handlers) live in `src/utils/`.
- No separate repository layer. Services use Mongoose models directly (see `docs/optional-rules/multi-tenancy.md` if multi-tenancy is enabled).
- Modules never import another module's model directly. They call that module's service directly (`<name>.service.ts`). No `index.ts`, no barrel files.

## Folder Structure

Each feature/module contains:

```
auth/
├── auth.controller.ts
├── auth.service.ts
├── auth.model.ts
├── auth.route.ts
├── auth.validation.ts
├── auth.interface.ts
└── auth.types.ts
```

Shared code lives in `src/config`, `src/utils`. Do not create files that stay unused or contain placeholder code.

---

## Optional rules

Optional rules live in `docs/optional-rules/`. Apply one only if Part B of `docs/master-prompt.md` lists it by name. Otherwise ignore them.

## Data Integrity

- Use MongoDB transactions for operations that change several documents which must succeed or fail together.
- Retryable mutating endpoints accept an idempotency key when a duplicate request would cause harm (for example payments).

---

## Flow

The request lifecycle is always:

```
route → middleware → controller → service → model
```

## Controller Rules

- Function-based controllers, exported as named exports:

```ts
export const login = async (req: Request, res: Response) => {
  try {
    const data = await AuthService.login(req.body);
    return sendSuccess(res, { message: 'Login successful', data });
  } catch (err: unknown) {
    return CatchError(err, res);
  }
};
```

- Always use try/catch with `CatchError(err, res)` from `src/utils/error.js`.
- Never use `AppError` or `sendError`.
- Controllers only: read the request, call **one** service function, call `sendSuccess`, and `catch (err: unknown) { return CatchError(err, res); }`.
- **No business logic, no DB calls, no `TryError` in controllers.**

## Service Rules

- All business logic and DB access lives in services.
- Services are the **only** place that throws `TryError`. Controllers never throw `TryError`.
- Services never import Express and never access Request/Response.
- Every module must have a `<name>.service.ts`, even a small one (e.g. health).
- Throw errors using `TryError(message, status, code?, details?)`:

```ts
if (!user) {
  throw TryError('User not found', 404);
}

// With optional code and details:
throw TryError('Database is not connected', 503, 'SERVICE_UNAVAILABLE', healthData);
```

- Reference module: `src/modules/health/` (controller, service, route, validation). Imitate this layout for every new module.

## Validation Rules

- Use Zod. Validate every request. Never trust client input.
- Zod schemas live in `*.validation.ts`. DTO types come from `z.infer`. Keep DTOs separate from interfaces.

## Database Rules

- Use Mongoose with timestamps.
- Add indexes where needed.
- Use unique constraints where required.
- Use proper schema types.

## Response Rules

- Use `sendSuccess` for success responses.
- Use `CatchError` inside controller catch blocks for all error responses.
- `sendError` is completely removed and must not be used.

## Authentication and Security

- JWT: short-lived access token, refresh token stored in the database and rotated on use.
- Passwords hashed with bcrypt. Never return the password.
- Email verification and password reset tokens expire and are single-use.
- RBAC middleware on every route. Roles: OWNER, ADMIN, RECEPTIONIST, DOCTOR, TELECALLER, ACCOUNTANT.
- Rate limit auth endpoints. Audit-log sensitive actions (for example role changes and deletions).

## API Docs

- Every API is documented in OpenAPI, generated from the Zod schemas and served dynamically at runtime via `GET /api/v1/docs/openapi.json`. The frontend generates its types directly from this running backend endpoint (`npm run api:types`), so keep schemas and route registrations accurate.

---

## Code Style

- No formatter is configured. My style is the law: copy the existing code, never invent a new style.
- Reference module: `src/modules/health/` (controller, service, route, validation) and `src/utils/error.ts`. Before writing any new module, open these files and imitate them exactly (structure, naming, return types, comments, spacing).
- Module layout: `src/modules/<name>/` always contains `<name>.controller.ts`, `<name>.service.ts`, `<name>.route.ts`, `<name>.validation.ts`. No `index.ts`, no barrel files.
- Route file: `import * as XController from './x.controller.js'`, `const XRouter = Router();` (PascalCase), register the OpenAPI path in the same file, then `XRouter.<method>(path, ...middleware, XController.fn)`, then `export default XRouter;`. `app.ts` imports it directly from `./modules/<name>/<name>.route.js`. No `index.ts`, no barrel files.
- Validation file: Zod schemas for the request and for the success and error responses. Success schema uses `success: z.literal(true)`; error schema uses `success: z.literal(false)`, `message`, `code` and optional `errors`.
- Controller: `Promise<Response | void>` return type, unused params prefixed with `_` (for example `_req`), a JSDoc comment on every exported handler, and `sendSuccess` always with an explicit `statusCode` (200 or 201).
- Errors: `throw TryError(...)` only in services; controllers always `catch (err: unknown) { return CatchError(err, res); }`. Never use `res.status(...).json(...)` for errors, never `next(err)` from a controller, never invent another error class.
- Always use semicolons; single quotes (double quotes only in JSX attributes and JSON); 2 spaces, never tabs; trailing commas wherever allowed.
- No fixed line width. Copy the layout of the reference files: short function signatures and short calls stay on one line, long import lists are broken one name per line.
- Braces: `try {`, `if (...) {`, loops, `switch` and function bodies keep `{` on the same line. `catch`, `else`, `else if` and `finally` go on a NEW line after the closing `}`, and their `{` goes on its own line below:

```ts
  try {
    if (!user) {
      throw TryError('User not found', 404, 'USER_NOT_FOUND');
    }
    else if (!user.isActive)
    {
      throw TryError('User is disabled', 403, 'USER_DISABLED');
    }
    else
    {
      return user;
    }
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
  finally
  {
    cleanup();
  }
```
- Keep the same import order and blank-line habits as the surrounding file. Never reformat code you are not changing.
- If unsure, copy the nearest existing example. If still unsure, ask me.
- Use async/await. Avoid nested callbacks.
- Prefer early return.
- Use meaningful variable names.
- Keep functions small. Avoid duplicate code.
- Prefer consistency over cleverness.

## Naming

`<feature>.controller.ts`, `.service.ts`, `.model.ts`, `.validation.ts`, `.interface.ts`, `.types.ts`, `.route.ts`.

## Imports

Prefer namespace imports for services:

```ts
import * as AuthService from "./auth.service.js";
```

## Comments

Write comments only when they explain WHY. No unnecessary comments.

## Testing and Git

- Write tests with the feature: unit tests for services, integration tests for APIs.
- Conventional commits (`feat(auth): add signup API`). Small commits, one branch per feature (`feat/sprintN-name`).

---

## AI Rules

- Follow the existing project structure. Never change architecture without asking.
- Ask before introducing a new dependency.
- Generate production-ready code. No placeholder code, no unused files.

## Definition of Done

Feature works, tests pass, lint passes, OpenAPI updated, no secrets in diff. Also fulfill any definition-of-done requirements in active optional rules from `docs/optional-rules/`.

## Lessons Learned (add agent mistakes here)

- (empty)
