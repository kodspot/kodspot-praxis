# ADR-0003: Modular architecture and permissions as data

Status: Accepted (Kishan, 3 Dec 2026)

## Context

The principal switches features per college: lab records, catalogue, attendance, marking, AI writing help, social sharing, announcements, showcase. More roles will be added later, so roles and permissions cannot be hard-coded. One engineer operates the system.

## Decision

**One deployable app, organised as modules.**

- Code lives in `apps/api/src/modules/<name>` and `apps/web/src/modules/<name>`.
- Each module has a manifest: its key, routes, navigation entries, permission keys, jobs and settings schema.
- A module toggle is a row in the generic `tenant_settings` table. When a module is off, its API routes return 404 and its navigation disappears. The `/bootstrap` endpoint tells the web app the tenant's branding, enabled modules and the user's permissions.

**Permissions.**

- Action names (`record.update`, `catalogue.edit`, ...) are typed constants in `packages/shared`, synced to the `permissions` table at deploy.
- Roles, the role-to-action map, user-to-role assignments (optionally scoped, for example to a batch) and per-user grants with expiry are rows in the database.
- One function decides: `can(user, action, resource)`. It combines the data with record-level policy functions kept in shared code.
- A route is registered through a factory that requires a permission key or an explicit `public: true`. A route with neither does not start.
- A test generates the authorisation matrix from the route registry: every route, every role, against another tenant's and another student's resource.

## Alternatives considered

- **Separately deployed services per module.** Operational cost with no benefit at this size.
- **Hard-coded role checks.** Blocks new roles and scatters rules.
- **An external policy engine (OPA, Cerbos).** Another service to run on a 4 GB VM.
- **Plugin packages per module.** More structure than eight modules need.

## Consequences

- Adding a role is data. Adding an action is a code change, because a handler must check it.
- A module must not import another module's internals. Shared code goes in a package.
- Isolation coverage grows automatically as routes are added.
