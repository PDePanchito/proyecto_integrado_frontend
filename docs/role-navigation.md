# Role navigation

Run `yarn dev`, open the local app and select an example profile. Each profile opens its first section. Each destination supports direct links, reload and browser history. The navigation highlights the current page and moves focus to its heading after navigation.

The development route is `/vista-previa/:role/:section?`. Its loader checks both the profile and the section. Production builds expose the public landing page. The profile chooser and preview route are development tools and do not create a session or access business records.

## Jobs and agenda (D3)

PR 3a adds protected placeholders for the register (`/jobs`), detail (`/jobs/:jobId`) and agenda (`/agenda`). The job route only accepts ASCII digits as an ID and rejects action segments. The server remains the authority for permissions.

| Role | Register | Detail | Agenda |
| --- | --- | --- | --- |
| Management | Obras | Obra | Agenda |
| Finance | Obras | Obra | No access |
| Supervisor | Obras | Obra | Agenda |
| Technician | Mis obras | Obra | Mi jornada |
| Reader | Registro de obras | Obra | No access |
| Warehouse | No access | No access | No access |

PR 3a leaves all menu entries and landing destinations unchanged. In 3b, «Obras», «Mis obras» and «Registro de obras» will link to `/jobs?status=en_proceso`, and `/panel/jobs` and `/panel/assigned` will redirect there for roles with those sections. In 3d, «Agenda» and «Mi jornada» will link to `/agenda`. The technician landing stays at `/panel/day`, which will redirect technicians to `/agenda`.

## Adding a screen

1. Put the screen beside its feature and register its real route in `app/routes.ts`.
2. Use the role menu in `app/features/navigation/role-navigation.ts` for labels, order and section IDs. Keep the screen's URL and the navigation target in agreement.
3. Mount `WorkspaceNavigation` with the role from the validated session once the backend session contract is available. Enforce permissions and record ownership on the API.
4. Exercise the allowed route, a direct visit outside the role's scope, keyboard focus, narrow layouts and both themes.
