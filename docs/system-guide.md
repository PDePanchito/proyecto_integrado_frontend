# System guide and mobile review (MVP-V3)

Brief guide to the currently implemented Omega FYAG screens, automatic service-sheet approval flow, and real-device findings from [MVP-V3 / frontend #28](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/28). It describes only active implemented behavior and marks pending modules explicitly without promising unimplemented features.

## Implemented workspaces by role

Routes are registered in `app/routes.ts` and menus are defined in `app/features/navigation/role-navigation.ts`. Business permissions and record ownership are enforced by the backend; routes require an authenticated session and an active network connection.

| Role | Implemented sections and routes | Scope and current limits |
| --- | --- | --- |
| `management` (Gerencia) | `Resumen` (`/panel/summary`), `Clientes` (`/clients`), `Proveedores` (`/suppliers`), `Inventario` (`/items`, `/items/new`, `/items/:id`, `/items/:id/edit`), `Búsqueda por QR` (`/search`), `Obras` (`/jobs`), `Agenda` (`/agenda`), `Auditoría` (`/panel/audit`), `Correcciones` (`/panel/corrections`), `Usuarios` (`/panel/users`) | Manages jobs, assignments, labor rates (**Tarifas de mano de obra**), read-only job costs (**Costos de la obra**), and per-job D12 summary fields. Unconnected budget/payment fields render `No disponible`; quote (`D8`) and receivables (`D10`) write flows are not persisted yet. |
| `warehouse` (Bodega) | `Inventario` (`/items`, `/items/:id`), `Búsqueda por QR` (`/search`), `Movimientos` (`/panel/movements`), `Correcciones` (`/panel/corrections`), `Proveedores` (`/suppliers`) | Views catalog and per-warehouse stock without prices (`currentListPrice` omitted), scans/searches item QR codes, and records purchase/dispatch movements. |
| `supervisor` (Supervisión) | `Obras` (`/jobs`, `/jobs/:jobId`), `Agenda` (`/agenda`), `Hojas de servicio` (`/jobs/:jobId/sheets`), `Mi equipo` (`/panel/team`) | Read access within assigned supervisor scope. Cannot approve service sheets or close jobs. |
| `technician` (Técnico) | `Mis obras` (`/jobs?status=en_proceso`), `Mi jornada` (`/agenda`), `/jobs/:jobId`, `/jobs/:jobId/sheets`, `/panel/day`, `/panel/sheets`, `/panel/service` | Uploads job photos (`Antes`, `Durante`, `Después`) and documents, drafts service sheets, selects photos, captures client signatures, submits for automatic approval, and starts corrections on open assigned jobs. |
| `finance` (Administración y finanzas) | `Clientes` (`/clients`), `Proveedores` (`/suppliers`), `Obras` (`/jobs`, `/jobs/:jobId`), `Oficina` (`/panel/office`), `Cobros` (`/panel/collections`), `Usuarios` (`/panel/users`) | Reads jobs, clients, and suppliers. Persisted quote creation (`D8`) and receivables collection (`D10`) flows remain pending backend contracts. |
| `reader` (Solo lectura) | `Registro de obras` (`/jobs?status=en_proceso`, `/jobs/:jobId`), `Registros autorizados` (`/panel/records`) | Read-only access with no mutation controls. |

`/panel/*` shells outside implemented API modules display Spanish role guidance (`ProtectedSection`) and use the shared loading, error retry, empty, and confirmation patterns.

## Service sheet and automatic approval flow

Service sheets do not wait for a supervisor's manual approval button. Once the technician saves the draft and attaches required evidence, the server validates every prerequisite — including an active **Gerencia** labor rate — and approves the version automatically as `Sistema`:

```mermaid
flowchart LR
  Photos["Upload 3+ job photos (/jobs/:id)"] --> Draft["Save sheet draft (/jobs/:id/sheets)"]
  Draft --> Evidence["Select 3 stored photos + draw & store signature"]
  Evidence --> Review["Revisar y enviar"]
  Review --> Check{"Checklist, hours, 3 photos, signature & labor rate OK?"}
  Check -- "No (missing field or rate)" --> Preserved["Draft preserved with specific Spanish guidance"]
  Check -- "Yes" --> Submit["Confirm: Enviar y aprobar automáticamente"]
  Submit --> Approved["Aprobada automáticamente by Sistema (immutable version)"]
  Approved --> Costs["Feeds labor hours into /jobs/:id costs (job stays open, stock unchanged)"]
  Approved --> Correction["Historial y correcciones: create new draft (requires fresh photos + signature)"]
```

Key operational notes for technicians and reviewers:
- **Pre-submission clarity:** `Fotos y firma` explains before submission that **3 stored photos and 1 client signature** are mandatory, while incomplete drafts can still be saved.
- **No labor rate configured:** Submitting without an applicable Gerencia rate displays `"Falta una tarifa aplicable. Solicita a Gerencia que la configure antes de volver a enviar."` and leaves the draft intact so work is not lost.
- **Immutability and job closure:** Automatic approval locks the approved version and updates job labor hours without closing the job or deducting warehouse stock (`Movimientos` handles inventory consumption separately).

## Prototype-to-real review checklist (V3)

Each integrated screen was checked against the Figma/prototype reference on these points:
1. **Role navigation:** Permitted destinations match the signed-in role; restricted routes deny access without issuing unauthorized writes.
2. **Forms and buttons:** Inputs retain typed values on validation errors; primary and cancel actions remain reachable and legible on narrow screens.
3. **Keyboard focus:** `Tab`, `Shift+Tab`, `Enter`, and `Escape` move cleanly without traps; dialogs keep cancel/confirm controls visible.
4. **Loading, network errors, empty states, and confirmations:** Missing data renders explicit Spanish empty states (`CollectionFeedback`), transient errors offer retry without faking zeros, and destructive/final actions require `ConfirmAction`.
5. **Technician pre-submission rules:** The 3-photo minimum, client signature requirement, and missing-rate guidance are visible before locking a version.

## Verification record and findings

Tests ran on an isolated local instance (local backend with `FILES_STORAGE=fake` and `SERVICE_SHEET_DEMO_CATALOG=true` exposed to the phone over an HTTPS tunnel) so synthetic remote `job 3` remained untouched for live demonstration.

| Device / browser | Role & route scope | Result |
| --- | --- | --- |
| **iPhone 15 · iOS 27.2.1 · Safari** (390 px width) | Technician (`tecnico.demo`) on `/jobs/5` and `/jobs/5/sheets` | Completed after fixes: uploaded 3 gallery photos (`Antes`, `Durante`, `Después`), created `Hoja 1`, stored touch signature (`Firma 6`), verified clear missing-rate message before rate setup, verified readable `Cancelar` button in `ConfirmAction`, and completed automatic approval after local rate setup. |
| **Google Chrome · Desktop fullscreen** (keyboard only) | Management (`gerencia.demo`) on `/jobs`, labor rates, `/jobs/5`, `/jobs/5/sheets`, and `/panel/summary` | Passed: `Tab`, `Shift+Tab`, and `Enter` navigated `Obras`, `Tarifas de mano de obra`, `Costos de la obra`, `Hojas de servicio`, and `Resumen` with no keyboard traps or clipped controls. |

### Resolved vs. pending observations

| Finding | Status | Details and fix |
| --- | --- | --- |
| **iOS Safari photo/camera selection silently discarded** (`/jobs/:id`) | **Fixed** | Returning from native iOS Photos/Camera fires `focus`/`visibilitychange`, synchronously setting `SessionRuntime` to `suspended` (`action.disabled = true`) right before `<input type="file">` triggers `onChange`, causing `FileUpload.choose` to drop selected files. Fixed in `app/features/files/file-upload.tsx` by gating selection on `action.busy` while keeping uploads disabled until verification finishes. Regression added in `app/features/jobs/job-files-session.test.tsx`. |
| **Clipped `Cancelar` button in `ConfirmAction` at 390 px** (`/jobs/:id/sheets`) | **Fixed** | Next to long confirm labels like `Enviar y aprobar automáticamente`, `Cancelar` overflowed the left edge of the modal (`"ancelar"`). Fixed in `app/components/confirm-action.tsx` with `max-w-full` dialog sizing, `flex-wrap gap-2` footer layout, and wrappable button styles (`app/components/shared-components.test.tsx`), verified on iPhone 15 Safari. |
| **Missing labor rate during local technician test** (`/jobs/:id/sheets`) | **Verified (expected)** | Before Gerencia configured a rate, submission returned `"Falta una tarifa aplicable. Solicita a Gerencia que la configure antes de volver a enviar."` and preserved the draft until Gerencia registered a rate. |
| **Android, Home Screen offline reload, real R2 latency, 200% zoom, screen reader** | **Pending** | Not covered in this physical-iPhone + desktop-Chrome pass; Android hardware testing and real R2 cellular upload timing remain tracked under V3/V5 notes. |
| **Quotes (`D8`) and receivables (`D10`) write flows** | **Pending** | Still pending backend persistence contracts; `/panel/summary` continues to display `No disponible` where a D12 source is unavailable. |
