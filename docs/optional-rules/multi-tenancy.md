Apply these rules only if Part B of docs/master-prompt.md lists `multi-tenancy` under Optional rules.

# Multi-Tenancy

- Every tenant-owned document has `tenantId` (and `branchId` where relevant).
- `tenantId` always comes from the authenticated token, never from request body or params.
- Tenant safety is enforced by one shared Mongoose plugin applied to every tenant-owned schema. It rejects any `find`, `update`, `delete`, or `aggregate` that has no `tenantId` filter, and auto-sets `tenantId` on create. Services must not bypass it.
- Every module needs tests proving tenant A cannot read or modify tenant B's data.
- Add indexes where needed (always include `tenantId` in compound indexes for tenant data).
- Use unique constraints where required (unique per tenant, not globally, for tenant data).
