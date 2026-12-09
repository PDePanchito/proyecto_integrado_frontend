# Role navigation

Run `yarn dev`, open the local app and select an example profile. Each profile opens its first section. Each destination supports direct links, reload and browser history. The navigation highlights the current page and moves focus to its heading after navigation.

The development route is `/vista-previa/:role/:section?`. Its loader checks both the profile and the section. Production builds expose the public landing page. The profile chooser and preview route are development tools and do not create a session or access business records.

## Jobs and agenda (D3)

PR 3b activates the protected job register (`/jobs`). The protected detail (`/jobs/:jobId`) and agenda (`/agenda`) remain placeholders. The job route only accepts ASCII digits as an ID and rejects action segments. The server remains the authority for permissions.

| Role | Register | Detail | Agenda |
| --- | --- | --- | --- |
| Management | Obras | Obra | Agenda |
| Finance | Obras | Obra | No access |
| Supervisor | Obras | Obra | Agenda |
| Technician | Mis obras | Obra | Mi jornada |
| Reader | Registro de obras | Obra | No access |
| Warehouse | No access | No access | No access |

«Obras», «Mis obras» and the new reader entry «Registro de obras» link to `/jobs?status=en_proceso` and are active throughout the jobs routes. The reader keeps «Registros autorizados». Legacy bookmarks `/panel/jobs` and `/panel/assigned` replace the current history entry with the register only for profiles that own those sections. Bare `/jobs` shows both statuses. Applied filters and the page number are shareable in the URL. The register makes read-only requests in pages of 20 and does not yet link rows to the detail. In 3d, «Agenda» and «Mi jornada» will link to `/agenda`. The technician landing stays at `/panel/day`, which will redirect technicians to `/agenda`.

## Adding a screen

1. Put the screen beside its feature and register its real route in `app/routes.ts`.
2. Use the role menu in `app/features/navigation/role-navigation.ts` for labels, order and section IDs. Keep the screen's URL and the navigation target in agreement.
3. Mount `WorkspaceNavigation` with the role from the validated session once the backend session contract is available. Enforce permissions and record ownership on the API.
4. Exercise the allowed route, a direct visit outside the role's scope, keyboard focus, narrow layouts and both themes.
