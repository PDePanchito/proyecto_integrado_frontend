# MVP delivery guide

Use this walkthrough to prepare and record a published demonstration for
[MVP-V5 / frontend #29](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/29).
Track full acceptance and the remaining dependencies in that issue.

## Published environment

| Entry | Address or reference |
| --- | --- |
| Application | https://fyag-omega-frontend.wellness-pilot.workers.dev |
| API health through the application | https://fyag-omega-frontend.wellness-pilot.workers.dev/api/health |
| Backend health | https://fyag-omega-backend.onrender.com/api/health |
| Delivery tracking | [FYAG Inacap board](https://github.com/users/PDePanchito/projects/3) |

At the December 12, 2026 checkpoint, frontend `ceb7aec995757c010873c8444f7de2f136a414c8`
was active at 100% on Worker `fyag-omega-frontend` version
`fa47ceb6-66e1-4cce-ba05-05ebfea1575d`. Six published assets matched the build.
Backend `c51e80b8bb86ddbd0509faf949204860d365310c` was live on Render deployment
`dep-dcemv18u01pc73df17sg`. Record the deployed revisions and date for each session.
See [deployment and proxy verification](cloudflare-deployment.md).

## Set up the demonstration

Arrange synthetic accounts and records through the private channel with Kesia and Francisco.
Keep credentials, private account identifiers and evidence contents out of issue comments and
screenshots. Sign in over HTTPS with the designated role and confirm the authorized workspace
returns after reload. The mobile PWA and business actions require a connection.
See [sign-in](login.md) and [mobile installation](mobile-installation.md).

## Published walkthrough

1. **Job and rate.** As Gerencia, open **Obras** (`/jobs`) and **Agenda** (`/agenda`).
   Find job 3, verify its assignment and open state, and inspect
   **Tarifas de mano de obra** → **Historial de tarifas**. Verify the designated CLP 18,000/hour
   demo rate and its **Vigencia desde (hora de Chile)** against the planned approval time.
   Leave **Registrar tarifa** unused. This global rate applies from its effective time.
   [Jobs evidence](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/20#issuecomment-7654687884) · [Rate UI #70](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/70)
2. **Purchase and dispatch.** As Bodega, use **Movimientos** (`/panel/movements`).
   Review **Ingreso por compra** with the designated supplier, document number, warehouse,
   article, quantity and **Costo unitario neto (CLP)**. Review **Salida de materiales a obra**
   with the same warehouse, the agreed article and **Obra en curso**. Before any authorized
   test write, record the matching warehouse stock in **Inventario**. Use **Registrar movimiento**
   once for each agreed operation and save its **Movimiento confirmado** folio. Reload and check
   the purchase increased stock and the dispatch reduced it by the expected quantities. After an
   uncertain response, use **Reintentar envío original** or check for the existing movement
   before doing anything else. [Inventory stock](items.md#warehouse-stock-selector-read-only) · [Movements UI #72](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/72)
3. **Service evidence.** Open job 3 → **Hojas de servicio** as Gerencia. Open sheet 1,
   then **Historial y correcciones**. Compare the current version and the historical
   version using **Versión a consultar**. Check the author, automatic approval time, hours,
   checklist, photos and signature for each version. Leave this completed submission
   and its correction intact. To demonstrate a new submission, use a separately agreed
   synthetic record with the assigned Técnico. Save the draft, link at least three stored
   photos and a synthetic signature via **Guardar selección de evidencias**, then use
   **Revisar y enviar**. If submission is uncertain, use **Reintentar mismo envío** or
   **Consultar hoja guardada**.
   [Service sheets](service-sheet-drafts.md) · [Private files](service-files.md)
4. **Costs.** As Gerencia, open **Costos de la obra** in the job detail and use **Actualizar costos**.
   Compare **Materiales**, **Mano de obra** and **Horas aprobadas** with the confirmed dispatch
   and effective approved sheet version, including after a correction. Check that stock and labor
   were each affected only by their intended operation. Record **Costo real** as partial if the
   server marks it partial, and read **Presupuesto aprobado**, **Margen estimado** and **Monto
   cobrado** as separate fields. Leave job 3 open and leave **Cerrar obra** unused.
   [Costs and closure UI #71](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/71)
5. **Audit.** As Gerencia, open **Auditoría** (`/panel/audit`), choose **Módulo** and
   **Tipo de registro**, enter **N.º de registro**, and press **Buscar**. Match **Movimiento de
   inventario** by folio and sheet events by record and version. For automatic approval look
   for **Hoja de servicio aprobada** with **Sistema** as the actor. Use **Actualizar** to allow
   for delayed events. Record operations that were actually observed, with the role, synthetic
   record reference, expected and actual results, deployed revisions and evidence link.
   [Audit filters and results](audit-history.md)

## Evidence and scope at the checkpoint

- The [earlier published deployment](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7643227288)
  and [file tests](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7643653453)
  recorded health, authentication and private R2 upload, readback and replay for synthetic files.
- Job 3 was open with its assigned team and one CLP 18,000/hour demo rate.
  Both trial service types remained enabled after the deployment above.
  [D6 prerequisites](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7654803250) · [D6 file revalidation](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7655019461)
- [Management readback](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7655188694)
  showed two automatically approved versions of one sheet. The original retained three hours
  and its evidence. The correction had four hours and separate evidence. After reload,
  labor was CLP 72,000 for the four current hours, with CLP 0 in materials at that checkpoint.
  Check the latest totals against subsequent movements before comparing results.
- Recheck the prerequisites before the next session. The temporary catalog and rate are
  synthetic demo inputs. Final business rules remain subject to agreement.
  Backend [#55](https://github.com/PDePanchito/proyecto_integrado_backend/pull/55),
  [#56](https://github.com/PDePanchito/proyecto_integrado_backend/pull/56) and
  [#58](https://github.com/PDePanchito/proyecto_integrado_backend/pull/58) are proposals
  for quotes, collections and payables.

## Isolated previews

- [Service sheets and files](service-sheet-drafts.md#combined-job-files-and-sheet-workflow)
  cover local evidence, submission and correction. The `seedPhotos` shortcut provides
  metadata only. Reload resets the fixture.
- [Quote drafts](quote-drafts.md) from [#69](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/69)
  demonstrate editing local material and labor lines. Production totals, persistence and
  approvals still need the D8 contract. Linking an approved quote to a job remains open in D3.
- [Accounts receivable](receivables.md) from [#73](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/73)
  demonstrates filtering synthetic documents and reading payment history. The D10 contract
  is needed for real balances, payment registration and replay behavior.

Keep local previews out of published acceptance evidence. Track outstanding real persistence
checks, closure on a separately designated job, finance, exports, critical fixes and final
review in [#29](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/29).
