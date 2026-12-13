# System guide and mobile review (MVP-V3)

Brief guide to the published Omega FYAG frontend up to `bace20c`, the automatic service-sheet approval flow, and real-device findings from [MVP-V3 / frontend #28](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/28). It describes implemented behavior on `main` and explicitly distinguishes unimplemented features from screens outside this mobile pass.

## Implemented workspaces by role

Routes are registered in `app/routes.ts` and menus are defined in `app/features/navigation/role-navigation.ts`. Business permissions and record ownership are enforced by the backend; routes require an authenticated session and an active network connection.

| Role | Implemented sections and routes | Implemented capabilities |
| --- | --- | --- |
| `management` (Gerencia) | `Resumen` (`/panel/summary`), `Clientes` (`/clients`), `Proveedores` (`/suppliers`), `Órdenes de compra` (`/panel/purchases`), `Inventario` (`/items`, `/items/new`, `/items/:id`, `/items/:id/edit`), `Búsqueda por QR` (`/search`), `Obras` (`/jobs`, `/jobs/:jobId`), `Hojas de servicio` (`/jobs/:jobId/sheets`), `Agenda` (`/agenda`), `Correcciones` (`/panel/corrections`), `Auditoría` (`/panel/audit`), `Usuarios` (`/panel/users`) | Manages jobs, assignments, and labor rates (**Tarifas de mano de obra**); reads job costs (**Costos de la obra**) and `/panel/summary`, including the linked net budget (`D8`/`D12`) and collected amount (`D10`/`D12`) per job (showing **$0 CLP** in «Monto cobrado» when a job has no payments, while `No disponible` applies only to fields the server reports as unavailable, such as an unlinked budget); reads purchase orders with net totals (`D9`, `/panel/purchases`); reviews reversals and physical counts (`/panel/corrections`) and audit logs (`/panel/audit`). `/panel/users` lists Omega accounts by role and status and lets Management deactivate or reactivate other accounts after confirmation. |
| `finance` (Administración y finanzas) | `Oficina` (`/panel/office`), `Clientes` (`/clients`), `Proveedores` (`/suppliers`), `Órdenes de compra` (`/panel/purchases`), `Obras` (`/jobs`, `/jobs/:jobId`, `/jobs/:jobId/budget`), `Cobros` (`/panel/collections`), `Pagos a proveedores` (`/panel/payables`), `Usuarios` (`/panel/users`) | Reads clients, suppliers, and jobs; manages quote/budget versions and links the approved version to an open job from `/jobs/:jobId/budget` (`D8`); registers purchase orders to suppliers with net prices in `/panel/purchases` (`D9`); registers receivable documents and records payments in `/panel/collections` (`D10`). Finance also registers [supplier invoices and payments](receivables.md#supplier-payables-mvp-d11) (`D11`). `/panel/office` links to these workflows. `/panel/users` shows role guidance only. |
| `warehouse` (Bodega) | `Inventario` (`/items`, `/items/:id`), `Búsqueda por QR` (`/search`), `Movimientos` (`/panel/movements`), `Correcciones` (`/panel/corrections`), `Proveedores` (`/suppliers`), `Órdenes de compra` (`/panel/purchases`) | Views catalog and per-warehouse stock without prices (`currentListPrice` omitted), scans/searches item QR codes, records purchase/dispatch movements, reads purchase orders without prices (`D9`), and inspects inventory reversals/counts. |
| `supervisor` (Supervisión) | `Obras` (`/jobs`, `/jobs/:jobId`), `Agenda` (`/agenda`), `Hojas de servicio` (`/jobs/:jobId/sheets`), `Mi equipo` (`/panel/team`) | Read access within assigned supervisor scope. Cannot approve service sheets or close jobs. `/panel/team` shows role guidance only. |
| `technician` (Técnico) | `Mis obras` (`/jobs?status=en_proceso`), `Mi jornada` (`/agenda`), `/jobs/:jobId`, `/jobs/:jobId/sheets`, `/panel/sheets`, `/panel/service` | Uploads job photos (`Antes`, `Durante`, `Después`) and documents, drafts service sheets, selects photos, captures client signatures, submits for automatic approval, and starts corrections on open assigned jobs. |
| `reader` (Solo lectura) | `Registro de obras` (`/jobs?status=en_proceso`, `/jobs/:jobId`), `Registros autorizados` (`/panel/records`) | Read-only access with no mutation controls. `/panel/records` shows role guidance only. |

Remaining role-guidance shells (Finance’s `/panel/users`, `/panel/team`, `/panel/records`, `/panel/sheets`, `/panel/service`) render `WorkspaceLayout` descriptions without dedicated API write modules.

## Service sheet and automatic approval flow

Service sheets do not wait for a supervisor's manual approval button. Submission separates **client-visible pre-confirmation checks** (which keep `Enviar hoja` disabled until the technician completes fields, **3 stored photos**, and **1 client signature**) from **server validation after confirmation** (including checking an applicable **Gerencia labor rate**):

```mermaid
flowchart LR
  Photos["Upload 3+ job photos (/jobs/:id)"] --> Draft["Save sheet draft (/jobs/:id/sheets)"]
  Draft --> Evidence["Select 3 stored photos + draw & store signature"]
  Evidence --> Review["Open Revisar y enviar"]
  Review --> VisibleCheck{"Client-visible checks OK? (type/checklist, hours, description, 3 photos, signature)"}
  VisibleCheck -- "No" --> Disabled["Antes de enviar lists missing items; Enviar hoja stays disabled"]
  VisibleCheck -- "Yes" --> Confirm["Confirm: Enviar hoja -> Enviar y aprobar automáticamente"]
  Confirm --> ServerCheck{"POST /service-sheets/:id/submit: server checks fields, storage & labor rate"}
  ServerCheck -- "Rejected (e.g. LABOR_RATE_NOT_CONFIGURED)" --> RateError["Draft preserved; shows Spanish error (request Gerencia rate before retrying)"]
  ServerCheck -- "HTTP 200 validated response" --> Approved["Hoja aprobada automáticamente by Sistema (immutable version)"]
  Approved --> Costs["Feeds labor hours into /jobs/:id costs (job stays open, stock unchanged)"]
  Approved --> Correction["Historial y correcciones: create new draft (requires fresh photos + signature)"]
```

Key operational notes for technicians and reviewers:
- **Visible prerequisites before confirmation:** Both `Fotos y firma` and `Revisar antes de enviar` (`Antes de enviar`) list missing requirements — enabled service type/checklist, required answers, work description, hours, **3 stored photos**, and **1 client signature** — and disable `Enviar hoja` while any item is missing. Incomplete drafts can still be saved at any time.
- **Post-confirmation rate check (`LABOR_RATE_NOT_CONFIGURED`):** Even when all technician inputs and evidence pass local checks, clicking `Enviar y aprobar automáticamente` may still be rejected by the server if Gerencia has not configured an applicable labor rate. The UI displays `"Falta una tarifa aplicable. Solicita a Gerencia que la configure antes de volver a enviar."` and preserves the editable draft until Gerencia configures a rate and the technician submits again.
- **Immutability and job closure:** Only a validated HTTP 200 server response completes automatic approval by `Sistema`, locking the approved version and updating job labor hours without closing the job or deducting warehouse stock (`Movimientos` handles inventory consumption separately).

## Prototype-to-real review checklist (V3)

Each integrated screen was checked against the prototype reference on these points:
1. **Role navigation:** Permitted destinations match the signed-in role; restricted routes deny access without issuing unauthorized writes.
2. **Forms and buttons:** Inputs retain typed values on validation errors; primary and cancel actions remain reachable and legible on narrow screens.
3. **Keyboard focus:** `Tab`, `Shift+Tab`, `Enter`, and `Escape` move cleanly without traps; dialogs keep cancel/confirm controls visible.
4. **Loading, network errors, empty states, and confirmations:** Missing data renders explicit Spanish empty states (`CollectionFeedback`), transient errors offer retry without faking zeros, and destructive/final actions require `ConfirmAction`.
5. **Pre-confirmation checklist vs. server validation at submission:** Before confirmation (`Antes de enviar`), `Revisar antes de enviar` disables `Enviar hoja` and lists missing fields, **3 required photos**, or signature; after confirmation (`Enviar y aprobar automáticamente`), server rejections such as `LABOR_RATE_NOT_CONFIGURED` preserve the draft with actionable Spanish feedback, and only a validated HTTP 200 response leads to `Hoja aprobada automáticamente`.

## Verification record and findings

Mobile and desktop keyboard checks ran on an isolated local instance (local backend with `FILES_STORAGE=fake` and `SERVICE_SHEET_DEMO_CATALOG=true` exposed to the phone over an HTTPS tunnel) so synthetic remote `job 3` remained untouched for live demonstration.

| Device / browser | Role & route scope | Result |
| --- | --- | --- |
| **iPhone 15 · iOS 27.2.1 · Safari** (390 px width) | Technician (`tecnico.demo`) on `/jobs/5` and `/jobs/5/sheets` | Completed after fixes: uploaded 3 gallery photos (`Antes`, `Durante`, `Después`), created `Hoja 1`, stored touch signature (`Firma 6`), confirmed `LABOR_RATE_NOT_CONFIGURED` feedback before rate setup while preserving the draft, verified readable `Cancelar` button in `ConfirmAction`, and completed automatic approval (`Hoja aprobada automáticamente`) after local rate setup. |
| **Google Chrome · Desktop fullscreen** (keyboard only) | Management (`gerencia.demo`) on `/jobs`, labor rates, `/jobs/5`, `/jobs/5/sheets`, and `/panel/summary` | Passed: `Tab`, `Shift+Tab`, and `Enter` navigated `Obras`, `Tarifas de mano de obra`, `Costos de la obra`, `Hojas de servicio`, and `Resumen` with no keyboard traps or clipped controls. |

### Resolved vs. out-of-scope / unimplemented items

| Finding or scope item | Status | Details |
| --- | --- | --- |
| **iOS Safari photo/camera selection silently discarded** (`/jobs/:id`) | **Fixed** | Returning from native iOS Photos/Camera fires `focus`/`visibilitychange`, synchronously setting `SessionRuntime` to `suspended` (`action.disabled = true`) right before `<input type="file">` triggers `onChange`, causing `FileUpload.choose` to drop selected files. Fixed in `app/features/files/file-upload.tsx` by gating selection on `action.busy` while keeping uploads disabled until verification finishes. Regression added in `app/features/jobs/job-files-session.test.tsx`. |
| **Clipped `Cancelar` button in `ConfirmAction` at 390 px** (`/jobs/:id/sheets`) | **Fixed** | Next to long confirm labels like `Enviar y aprobar automáticamente`, `Cancelar` overflowed the left edge of the modal (`"ancelar"`). Fixed in `app/components/confirm-action.tsx` with `max-w-full` dialog sizing, `flex-wrap gap-2` footer layout, and wrappable button styles (`app/components/shared-components.test.tsx`), verified on iPhone 15 Safari. |
| **Post-confirmation `LABOR_RATE_NOT_CONFIGURED` handling** (`/jobs/:id/sheets`) | **Verified (expected)** | Before Gerencia configured a rate, confirming submission returned `LABOR_RATE_NOT_CONFIGURED` (`"Falta una tarifa aplicable. Solicita a Gerencia que la configure antes de volver a enviar."`) and kept the draft editable until Gerencia registered a rate. |
| **Implemented screens not covered by this iPhone 15 pass** | **Out of mobile pass scope** | Finance `D8` budget management (`/jobs/:jobId/budget`), `D10` receivables (`/panel/collections`), `Management` D12 linked-net/collected readback, physical Android hardware, Home Screen standalone offline reload, real Cloudflare R2 cellular upload latency, 200% zoom, and screen readers were not exercised in this iPhone 15 session (D8/D10 have dedicated unit/browser suites in `main` `bace20c`). |
| **Remaining unimplemented features** | **Pending implementation** | Dedicated write workflows for the remaining `/panel/*` role-guidance shells (Finance’s `/panel/users`, `/panel/team`, `/panel/records`, `/panel/sheets`, `/panel/service`) are not implemented yet. |
