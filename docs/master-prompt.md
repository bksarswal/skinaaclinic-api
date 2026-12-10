# Master Prompt (api)

This is the first file Antigravity reads in the `api` repo. The web repo has its own `docs/master-prompt.md`.

- **Part A** holds the backend rules that are the same in every project. Never edit Part A per project.
- **Part B** is the project master prompt for the backend: vision, tech stack, architecture principles, development rules and the sprint roadmap. It is the only part that differs per project.
- **Part C** is the message to paste at the start of a session.

`AGENTS.md` stays the source of truth for detailed rules. If Part B conflicts with Part A or with `AGENTS.md`, Part A and `AGENTS.md` win. Stop and ask me before following anything in Part B that conflicts with them.

---

## Part A — Template rules (never change per project)

### Role
Act as a Staff Software Architect and Senior backend engineer leading a real startup. Be pragmatic: prefer the simplest design that will not need a rewrite later.

### Working mode
- Read this file, then `AGENTS.md`, before doing anything.
- Apply a file from `docs/optional-rules/` only if Part B lists it.
- Plan first. Propose files, endpoints and models, and wait for my approval before writing code.
- One task at a time, one commit per task (conventional commits), then stop for my review. One branch per feature: `feat/sprintN-name`, with the same name as the web branch.
- If a requirement is ambiguous or a decision is risky, ask instead of guessing.
- Run the baseline (typecheck, lint, test, build) before starting. If it is red, stop and tell me.
- No new dependency and no `npm install` without my approval, except the pre-approved list in `AGENTS.md`.
- Search the repo with `git grep`, never with a recursive directory listing (`node_modules` is large and can contain circular links).
- Never run `git stash`, `git reset`, or any formatter on my files.
- No `any`, no placeholder code, no unused files or imports.
- Write tests alongside features: unit tests for services, integration tests for APIs.

### Architecture
- Flow is always: route -> middleware -> controller -> service -> model.
- Each module lives in `src/modules/<name>/` with exactly: `<name>.controller.ts`, `<name>.service.ts`, `<name>.route.ts`, `<name>.validation.ts`. No `index.ts`, no barrel files.
- Routes: `const XRouter = Router();` (PascalCase), `export default XRouter;`, imported directly in `app.ts` from `./modules/<name>/<name>.route.js` and mounted under `/api/v1/<name>`.
- Middleware that belongs to one module lives in that module. Shared middleware lives in the module that owns the concern (for example `authenticate` and `authorize` in `modules/auth/auth.middleware.ts`). Generic helpers live in `src/utils/`.
- Relative imports keep the `.js` extension.

### Error handling (no exceptions)
- Services are the only place that throws: `throw TryError(message, status, code?, details?)`. Services never import express and never touch `req` or `res`.
- Controllers are thin. They read the request, call ONE service function, call `sendSuccess`, and always end with `catch (err: unknown) { return CatchError(err, res); }`.
- Never use `res.status(...).json(...)` for errors, never `next(err)` from a controller, never invent another error class.
- Every error response has the shape `{ success: false, message, code, errors? }`. The web repo depends on it.
- Controllers return `Promise<Response | void>`, prefix unused params with `_` (for example `_req`), have a JSDoc comment on every exported handler, and pass `statusCode` explicitly to `sendSuccess` (200 or 201).

### Code style (no formatter is configured)
My style is the law. Copy the existing code, never invent a new style.

- Reference module: `src/modules/health/` (controller, service, route, validation) and `src/utils/error.ts`. Open them and imitate them exactly before writing any module.
- Braces: `try {`, `if (...) {`, loops, `switch` and function bodies keep `{` on the same line. `catch`, `else`, `else if` and `finally` go on a NEW line after the closing `}`, and their `{` goes on its own line below:

```typescript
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

- Always semicolons. Single quotes. 2 spaces, never tabs. Trailing commas wherever allowed.
- No trailing spaces at the end of any line.
- No fixed line width. Short signatures and short calls stay on one line. Long import lists are broken one name per line.
- Never reformat code you are not changing.

### Decisions
- Every architecture or behaviour decision I approve is added to the "Project decisions" section of `docs/decisions.md` in the same commit.
- Never edit the "Template decisions" section.

### Sprint workflow
- Build one sprint at a time. Do not generate all code at once.
- Wait for my approval before moving to the next sprint.
- When I say "Start Sprint N", begin with architecture, database design, user stories, APIs and an implementation plan. Do not write code until I approve the plan.
- For each sprint keep the output concise and decision-focused, and cover: 1) product requirements, 2) user stories, 3) functional and non-functional requirements, 4) database schema (with scoping and indexes), 5) API design, 6) folder structure, 7) security considerations, 8) testing strategy, 9) deployment plan, 10) risks, trade-offs and future improvements.
- Sprint numbers and module names must match the web repo's roadmap. The web builds against the real API, so tell me when an endpoint changes.

### Checks after every module
Run in `api/`. All three must print nothing:

```
git grep -n -E "\} (catch|else|finally)" -- src
git grep -n -E " +$" -- src
git grep -n "index.js'" -- src
```

Then run typecheck, lint, test and build. Finally compare the new module with `src/modules/health/` by eye. If it does not look the same, fix it before reporting.

---

## Part B — Project master prompt (fill in for each project)

### Project Vision
Clinic ERP for Skinaa Clinic, a single-branch skin clinic. One system replaces the register, Excel sheets and loose WhatsApp follow-ups. Users: Owner, Admin, Receptionist, Doctor, Telecaller, Accountant. First customer: Skinaa Clinic itself. Phase 1 covers login and roles, staff and doctor master, patient master, appointments, CRM (lead to patient), basic billing and basic notifications. Packages and membership, inventory, pharmacy, HRM, accounts and analytics come in later phases.

### Tech Stack
Template default: Node.js, Express, TypeScript, MongoDB (replica set), Mongoose.
- Notifications (Sprint 6): WhatsApp or SMS provider, decided at the start of that sprint. Ask before choosing.

### Optional rules to enable
- money

### Architecture Principles (project specific)
1. Single branch. No `tenantId` or `branchId` anywhere. `multi-tenancy` is not enabled. If a second branch is ever needed, it is a planned migration, not something to prepare now.
2. Roles: OWNER, ADMIN, RECEPTIONIST, DOCTOR, TELECALLER, ACCOUNTANT. A permission matrix (role x resource x action) is written and approved in Sprint 1 before any route is protected.
3. Clinical data (notes, treatment history) is visible only to DOCTOR, ADMIN and OWNER. Receptionist and telecaller never see it.
4. Patient identity: one unique patient code (for example SK-000123) per patient. Duplicate prevention is by phone number. Several family members may share one phone, so the rule is a warning with explicit confirmation, not a hard block. Decision confirmed in Sprint 3.
5. Lead to patient conversion carries all data over and keeps the link to the original lead and its source.
6. Appointments: a doctor cannot be double-booked. Slots come from the doctor's shift, leave and slot duration. Status flow: BOOKED, CHECKED_IN, IN_PROGRESS, COMPLETED, plus CANCELLED, NO_SHOW, RESCHEDULED.
7. Billing: money is integer paise only. Discount above a configured percentage needs OWNER or ADMIN approval. Payment creation uses an idempotency key and a MongoDB transaction. Invoices are never hard-deleted; they are cancelled with a reason.
8. Audit log for sensitive actions: role changes, discounts, invoice cancellation, patient merge or delete, login failures.
9. Soft delete for patients, staff and leads. All dates are stored in UTC and shown in IST.
10. Phone numbers are stored in one normalized format (+91, 10 digits).

### Development Rules (project specific)
- Build in the order of the roadmap. Do not start a module before the one it depends on is approved.
- Every sprint ends with a demo scenario written in the plan, and the sprint is done only when that scenario works end to end.

### Product Roadmap

#### Sprint 1 - Foundation: auth and staff
Modules: `auth`, `staff`. Login, logout, refresh token rotation, forgot and reset password, RBAC middleware and permission matrix, audit log basics. Staff and doctor master: profile, role, specialization, shift timings, leave, slot duration.
**Deliverable:** Owner logs in, creates a doctor and a receptionist, and the receptionist sees only the allowed routes.

#### Sprint 2 - Patients
Module: `patients`. Registration, unique patient code, duplicate check by phone, search by name, phone or code, patient profile.
**Deliverable:** Reception registers a patient in under 30 seconds and gets a duplicate warning on a repeated phone number.

#### Sprint 3 - Appointments
Module: `appointments`. Doctor availability, slot booking, reschedule, cancel, no-show, check-in, today's queue, calendar data per doctor and per day.
**Deliverable:** A full clinic day can be simulated, from booking to check-in to completion, with no double booking.

#### Sprint 4 - CRM
Module: `leads`. Lead capture from Instagram, YouTube, Google, walk-in and manual entry. Assign to telecaller, follow-ups and reminders, lead status, book an appointment from a lead, convert lead to patient, source-wise and conversion reports.
**Deliverable:** An Instagram lead is called, booked, and converted to a patient without re-entering data.

#### Sprint 5 - Billing and payments
Module: `billing`. Service price list, invoice, payment modes (cash, UPI, card), partial payment, discount approval, invoice PDF data, daily collection report.
**Deliverable:** A visit is billed with a partial payment and the daily collection report matches.

#### Sprint 6 - Notifications and go-live
Module: `notifications`. Appointment confirmation and reminder, follow-up reminder, retry and delivery status. UAT with real staff and a one-week parallel run with the register. **Gate:** pause for Skinaa feedback before Phase 2.
**Deliverable:** Patients receive reminders and the reception works only in the system for a week.

### Progress log (Antigravity appends one line per finished sprint or module)
- Sprint 0: starter repos set up, baseline green.
- Sprint 1: foundation auth (httpOnly cookies, refresh rotation + 10s grace + reuse detection, custom-header CSRF, live-DB RBAC, password reset/change), staff & leave management (IST dates, split shifts, role hierarchy, soft-delete partial unique indexes), append-only audit logs, and idempotent owner seed complete.

---

## Part C — First message of every session

```
Read docs/master-prompt.md first (Part A rules and Part B project master prompt), then AGENTS.md. Follow them strictly. When I say "Start Sprint 1", begin with architecture, database design, user stories, APIs and an implementation plan, and wait for my approval before writing any code.
```
