# MVP delivery guide

This is a partial delivery checklist for [MVP-V5 / frontend #29](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/29).
It does not certify final MVP acceptance. The issue owns the complete dependency
list and acceptance criteria; use it to track remaining scope without duplicating it here.

## Published environment

| Entry | Address or reference |
| --- | --- |
| Application | https://fyag-omega-frontend.wellness-pilot.workers.dev |
| API health through the application | https://fyag-omega-frontend.wellness-pilot.workers.dev/api/health |
| Backend health | https://fyag-omega-backend.onrender.com/api/health |
| Delivery tracking | [FYAG Inacap board](https://github.com/users/PDePanchito/projects/3) |

Deployment checkpoint for the service sheet rehearsal, December 12, 2026

- Frontend `main` at `ceb7aec` passed 3,762 application tests and 17 Worker tests.
  The published manifest, job route and warehouse selector matched that build byte for byte.
  See the [build verification](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/29#issuecomment-7654979266).
- Render served backend `master` at `e01fbc7` with both trial service types enabled.
  Their labels, IDs, versions and required checklist items matched the
  [trial catalog](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7655019461).
  The trial values are synthetic. FYAG still needs to confirm its business catalog.

The [deployment record](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/29#issuecomment-7655145752)
identifies the Worker version serving that frontend build and the subsequent backend
revision used for management readback.

Before a later delivery session, record its actual deployed revisions and date in
#29; this dated checkpoint is not a promise that deployments remain unchanged.
Later on December 12, the team verified the finance screens on
[`bace20c`](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/29#issuecomment-7660542511)
and published the mobile corrections in
[`af5701c`](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7661889406).
See [deployment and API proxy](cloudflare-deployment.md) for publishing and verification.
The separate prototype is a historical reference, not the delivery environment.

## Private demonstration access

Arrange designated synthetic accounts and a designated job through the agreed
private channel with Kesia and Francisco. Share no passwords, cookies, tokens,
stored browser credentials or private account identifiers in this guide, issues or captures.
Use each account only for its authorized role and the agreed test records.
See [login and protected navigation](login.md) and [mobile installation](mobile-installation.md).
Business operations require a connection; the application does not queue offline writes.

## Walkthrough of implemented screens

These are steps to verify, not a record of newly passed acceptance tests.
Record observed results and safe evidence on the corresponding issue.

1. Open the application over HTTPS and sign in with designated access. Reload the
   current screen and confirm the authorized workspace returns; follow the login guide.
2. **Job and rate.** As Gerencia, open **Obras** (`/jobs`) and **Agenda** (`/agenda`).
   See [creation](jobs-create.md), [assignments](jobs-edit.md) and [agenda](jobs-agenda.md).
   Find job 3, verify its assignment and open state, and inspect
   **Tarifas de mano de obra** → **Historial de tarifas**. Verify the designated CLP 18,000/hour
   demo rate and its **Vigencia desde (hora de Chile)** against the planned approval time.
   Leave **Registrar tarifa** unused. This global rate applies from its effective time.
   [Jobs evidence](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/20#issuecomment-7654687884) · [Rate UI #70](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/70)
3. **Purchase and dispatch.** For a separately agreed test, use the Bodega role in **Movimientos** (`/panel/movements`).
   Review **Ingreso por compra** with the designated supplier, document number, warehouse,
   article, quantity and **Costo unitario neto (CLP)**. Review **Salida de materiales a obra**
   with the same warehouse, the agreed article and **Obra en curso**. Before any authorized
   test write, record the matching warehouse stock in **Inventario**. Use **Registrar movimiento**
   once for each agreed operation and save its **Movimiento confirmado** folio. Reload and check
   the purchase increased stock and the dispatch reduced it by the expected quantities. After an
   uncertain response, use **Reintentar envío original** or check for the existing movement
   before doing anything else. [Inventory stock](items.md#warehouse-stock-selector-read-only) · [Movements UI #72](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/72)
4. **Read the protected sheet.** As Gerencia, open job 3 → **Hojas de servicio** → **Abrir hoja 1**.
   In **Historial y correcciones**, use **Versión a consultar** to compare the author,
   automatic approval, hours, photos and signature on both versions. Use a separate job
   for any new submission. See [service sheets](service-sheet-drafts.md) and
   [private files](service-files.md).
5. **Costs.** As Gerencia, open **Costos de la obra** in the job detail and use **Actualizar costos**.
   Compare **Materiales**, **Mano de obra** and **Horas aprobadas** with the confirmed dispatch
   and effective approved sheet version, including after a correction. Check that stock and labor
   were each affected only by their intended operation. Record **Costo real** as partial if the
   server marks it partial, and read **Presupuesto aprobado**, **Margen estimado** and **Monto
   cobrado** as separate fields. Leave job 3 open and leave **Cerrar obra** unused.
   [Costs and closure UI #71](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/71)
6. **Audit.** As Gerencia, open **Auditoría** (`/panel/audit`), choose **Módulo** and
   **Tipo de registro**, enter **N.º de registro**, and press **Buscar**. Match **Movimiento de
   inventario** by folio and sheet events by record and version. For automatic approval look
   for **Hoja de servicio aprobada** with **Sistema** as the actor. Use **Actualizar** to allow
   for delayed events.
   [Audit filters and results](audit-history.md)
7. For each committed synthetic operation, reload and read the saved record from
   the API. Record the expected/actual result, role, synthetic record reference,
   deployed revision, PR and evidence link; do not count in-memory previews as persistence.

## Published rehearsal with synthetic data

Use [job 3](https://fyag-omega-frontend.wellness-pilot.workers.dev/jobs/3) and
[its sheet history](https://fyag-omega-frontend.wellness-pilot.workers.dev/jobs/3/sheets).
Keep this job open for the presentation. The global demo rate is already registered.
Do not submit another sheet or change the rate to reproduce these results.

The [initial file checks](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7643653453)
covered synthetic uploads, download integrity and access restrictions. In the
[authenticated API rehearsal](https://github.com/PDePanchito/proyecto_integrado_backend/issues/40#issuecomment-7655138482),
the assigned technician linked those files to the job and completed one sheet.
Two photos with a signature and three photos without one both failed submission.
The draft survived both failures. Retrying creation and submission with the same
respective keys preserved a single sheet and a single labor charge.

| State observed by Gerencia | Approved hours included in costs | Labor at 18,000 CLP/h |
| --- | ---: | ---: |
| Original approved automatically | 3 | 54,000 CLP |
| Correction pending | 0 | 0 CLP |
| Correction approved automatically | 4 | 72,000 CLP |

The correction required a new signature. Each approved version retains three photos
and its own signature. In Audit, compare each technician submission with its linked
system approval. In Costs, check that only the current version contributes labor.
The [Edge readback as Gerencia](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7655188694)
confirmed both versions and CLP 72,000 of labor after reload. Check for later dispatches
before comparing the total job cost with the rehearsal.
This rehearsal used no declared materials. Inventory movements are a separate workflow.

## Finance rehearsal on job 4

Use these existing synthetic records in read-only mode. Leave job 3 open for the
service-sheet walkthrough. If a value differs, record the observed value and check
the history before proceeding. Do not create another invoice, decision or payment.

1. **Finanzas** · Open [job 4](https://fyag-omega-frontend.wellness-pilot.workers.dev/jobs/4)
   and confirm the code `QA-FIN-20261212-01`. In [Presupuestos](quote-drafts.md),
   inspect budget 1, version 1, and reload. The linked version has a simulated
   approval, CLP 84,033.61 net, CLP 15,966.39 VAT and CLP 100,000 gross.
   [Published D8 evidence](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/23#issuecomment-7660458901)
2. **Finanzas** · Open [Cobros](https://fyag-omega-frontend.wellness-pilot.workers.dev/panel/collections),
   choose **Vencido** and inspect `QA-FIN-DOC-20261212-01`. Reload and check the
   [history](receivables.md). The single payment of CLP 30,000 on December 12,
   reference `QA-FIN-ABONO-20261212-01`, leaves CLP 70,000 outstanding.
   [Published D10 evidence](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/25#issuecomment-7660511749)
3. **Gerencia** · Sign in separately. Search for the same job code in
   [Resumen](https://fyag-omega-frontend.wellness-pilot.workers.dev/panel/summary)
   and select **Ver costos**. Check CLP 84,033.61 for the linked net budget
   and CLP 30,000 collected. Direct visits to `/jobs/4/budget` and
   `/panel/collections` should show **Acceso restringido**.
   [Published management evidence](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/29#issuecomment-7660542511)

## Isolated service-sheet demonstration

For a local review of the component states, use the existing
[combined job-files and sheet workflow](service-sheet-drafts.md#combined-job-files-and-sheet-workflow).
It documents starting the preview and opening `?workflow`: upload synthetic photos,
select them, draw/store a synthetic signature, save and submit the sheet, then inspect
history and create a correction. Use `?workflow&trialCatalog` to enable two trial
service types and checklists locally. The preview flag has no effect on the API.

Reloading resets the in-memory data. The optional `?workflow&seedPhotos` shortcut
seeds metadata without photo bytes and does not demonstrate upload or content delivery.
Neither preview establishes real authentication, R2 storage, persistence, costs or stock.
Frontend [#67](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/67) and backend
[#54](https://github.com/PDePanchito/proyecto_integrado_backend/pull/54) deliver examples/tests;
their integration does not enable the production service catalog.

## Remaining delivery gates

- **D6 / [frontend #21](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21):**
  the [local iPhone run](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7661889406)
  covered gallery selection and signature. Verify direct camera capture and reload
  on the published site with a phone. Use a separate test job to compare stock
  before and after declaring materials. The [CI stock check](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7655688774)
  ran on a disposable database. Confirm the final service checklists with FYAG.
- **Purchases and payments** · Check [D9](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/24)
  and [D11](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/26)
  before presenting either flow. Verify the order after reload, compare stock before
  and after creation, and check that retrying a supplier payment leaves one entry.
  Keep supplier payments separate from job 4 customer collections.
- **Exports** · Check [D14](https://github.com/PDePanchito/proyecto_integrado_backend/issues/17)
  before promising downloads. Compare both files against the same selected job
  and verify that unauthorized roles cannot download them.
- **Full MVP:** use the dependency list and criteria in #29 to verify materials, costs/closure,
  budgets, purchases, payments, audit and exports. Existing screens, health responses and
  merged PRs do not by themselves satisfy those flows. Link real evidence to each story.

Keep #29 open until its full published flows, reload persistence, issue-linked evidence,
critical-error review and final Francisco review are complete. Record limitations explicitly.
