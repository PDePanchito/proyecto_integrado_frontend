# Audit history

Gerencia opens **Auditoría** at `/panel/audit` when login is enabled. The screen reads
`GET /api/audit/events` and `GET /api/audit/actors`. The backend repository documents both in
`docs/audit-api-contract.md`. The API authorizes every request: the menu only hides the section
from other profiles, and other roles receive `403`.

## Filters

- **Desde** and **Hasta** are whole days in continental Chile time (`America/Santiago`). The screen
  sends local midnight of Desde and the local midnight after Hasta, because the API end is
  exclusive. On the September change, when midnight does not exist, it sends the first valid instant.
- **Responsable** lists every account from `GET /api/audit/actors`, active or deactivated, because
  their past operations stay in the history, plus the fixed option **Sistema (procesos
  automáticos)**, which sends `actor=system`. If the list fails to load, the other filters keep
  working.
- **Módulo** (Inventario, Artículos, Clientes, Proveedores, Obras, Costeo, Archivos or Hojas de servicio) narrows
  **Acción** and **Tipo de registro**. **Tipo de movimiento** appears only for the action **Movimiento de inventario**.
  Closing a job belongs to Costeo, so a job's whole history needs **Todos los módulos** with
  **Tipo de registro** Obra and its number.
- **N.º de registro** requires a record type. It accepts digits, or `MOV-403` for movements.
- Invalid filters are explained beside the field, receive focus and are not sent.

## Results

- 20 operations per page, newest first. **Actualizar** reloads the first page with the applied
  filters. New operations reach the history through the outbox, so they can take a few seconds.
- Columns: Fecha, Responsable, Operación, Registro afectado and Detalle. Dates use `es-CL` in
  Chile time.
- Automatic operations show a **Sistema** chip with “Proceso automático”. People show their display
  name, or “Cuenta N” when the name is unavailable.
- Job operations name the client by number and the supervisor and technicians by display name.
  File operations show the type, size, job, service sheet version ID and deletion reason, never the
  file name or link. Their `sheetId` is the sheet version's record ID, not its sequence number.
  Labor-rate operations show no amounts.
- Service sheet operations show the job and the version ID (“ID de versión: 501”), which is the
  stored version's record ID, not its sequence number within the sheet, because the event only
  carries the ID. Edits add the save count (“Revisión: de 1 a 2”) and corrections name the version
  ID they replace (“Reemplaza a: ID de versión 501”). Approval happens
  automatically on submission, so it shows **Sistema** with “Origen: Automática al enviar la hoja”.
  Hours, materials, descriptions, photos and signatures never appear.
- Client, supplier and item edits name only the changed fields, never their values. A supplier
  bank account change appears as “Cuenta bancaria” without the bank data. Items show their code
  (for example ART-001); clients and suppliers show their number.
- **Detalle** shows only the allowlisted fields of each action in `describeEvent`
  (`app/features/audit/audit-labels.ts`). Any other field the API returns stays hidden. Unknown
  actions appear as “Operación no reconocida” without details. Rejected attempts show
  “Intento rechazado”.
- The screen has no edit or delete controls; the API exposes only reads.

## Errors

| Response | Screen |
|---|---|
| `401` from `/events` or `/actors` | Dispatches `omega:session-required`, like the other screens: the session ends and the sign-in form replaces the workspace. A request cancelled because the screen closed does not end the session. |
| `403 FORBIDDEN` | Explains that the profile lacks permission. No retry. |
| `400 VALIDATION_FAILED` | Field-specific message from the contract. No retry. |
| `503 AUDIT_UNAVAILABLE`, `5xx`, timeout, network loss, unexpected body | Spanish message with **Reintentar**. |

## Adding an audited action

1. Emit the event in the backend and document its `record`, `related` and `details` in the contract.
2. Add its labels in `audit-labels.ts`, its allowed details in `describeEvent` and the action in
   `actionsByModule` (`audit-filters.ts`).
3. Cover the row in `audit-labels.test.ts` and, for new filters, `audit-history.test.tsx`.

## Manual check

Start the backend with `FRONTEND_ORIGIN=http://localhost:5173`, the exact browser origin, and run
`OMEGA_LOGIN_ENABLED=true yarn dev` (see [login](login.md)). Then:

1. Sign in with a Gerencia account, open **Auditoría** and check the filters and paging.
2. Perform an inventory, item, client, supplier, job, file or service sheet operation with another account, wait a few seconds and press
   **Actualizar**: the new operation appears first.
3. Delete the `__Host-omega_session` cookie in the browser's developer tools and press
   **Actualizar**: the sign-in form appears with “Tu sesión terminó. Inicia sesión de nuevo para
   continuar.”
4. Sign in with any other profile: the menu has no **Auditoría**, and `/panel/audit` shows
   “Acceso restringido”.

Not covered yet: PDF or Excel export, and access and payment events, which the backend does not
emit yet.
