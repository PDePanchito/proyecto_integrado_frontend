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

Deployment checkpoint, December 12, 2026 ([published verification](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7643227288)):

- Frontend `main`: `956e8d3e63d828e178d1c01fabe47cb29ca6ec05`;
  Worker `fyag-omega-frontend`, version `9578dbf8-e1f4-48a5-b278-4dcc8898b64b`, active at 100%.
- Backend `master`: `c01bd63b7a70176c3afdacb412da0f6e69549d4e`;
  Render deployment `dep-dcebna68bjmc73ftdg60`, live.
- Public routes and health checks returned 200; anonymous session access returned 401.
  Nine published frontend assets matched the local build. These checks establish
  deployment availability, not authenticated persistence or complete business flows.

Before a later delivery session, record its actual deployed revisions and date in
#29; this dated checkpoint is not a promise that deployments remain unchanged.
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
2. With Gerencia, open `/jobs` and `/agenda`, apply an available filter and inspect
   the designated job. Follow [job creation](jobs-create.md), [editing and assignments](jobs-edit.md)
   and [agenda](jobs-agenda.md) for supported actions. Perform writes only on designated data.
3. From the job detail, open its service sheets. Follow [service sheets](service-sheet-drafts.md)
   and [private files](service-files.md) for the technician draft, evidence, submission,
   history and correction workflow once the D6 prerequisites below are available.
4. With Gerencia, open `/panel/audit`, apply the relevant record filter and inspect
   authorized events using [audit history](audit-history.md). A rendered list alone
   does not establish that a newly performed operation reached the audit store.
5. For each committed synthetic operation, reload and read the saved record from
   the API. Record the expected/actual result, role, synthetic record reference,
   deployed revision, PR and evidence link; do not count in-memory previews as persistence.

The earlier [D6 precheck](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7642393394)
confirmed management login and an empty sheets list. The subsequent
[real API file verification](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21#issuecomment-7643653453)
confirms technician login, no assigned jobs, denial of access/draft creation on an
unassigned job, and denial of anonymous file access. With R2 configured, three synthetic
photos and a synthetic signature were uploaded and downloaded through the published API;
download sizes/SHA-256 matched, signature bytes were preserved, and repeated uploads
returned the same file IDs. All four files remain unassociated with a job or sheet version.
This verifies file operations, not sheet submission/approval, hour-charge idempotency,
management viewing of sheet evidence, corrections or new visual QA.

## Isolated service-sheet demonstration

For a local UI demonstration, use the existing
[combined job-files and sheet workflow](service-sheet-drafts.md#combined-job-files-and-sheet-workflow).
It documents starting the preview and opening `?workflow`: upload synthetic photos,
select them, draw/store a synthetic signature, save and submit the sheet, then inspect
history and create a correction. Use `?workflow&trialCatalog` to enable two trial
service types/checklists; they are not the enabled production catalog.

Reloading resets the in-memory data. The optional `?workflow&seedPhotos` shortcut
seeds metadata without photo bytes and does not demonstrate upload or content delivery.
Neither preview establishes real authentication, R2 storage, persistence, costs or stock.
Frontend [#67](https://github.com/PDePanchito/proyecto_integrado_frontend/pull/67) and backend
[#54](https://github.com/PDePanchito/proyecto_integrado_backend/pull/54) deliver examples/tests;
their integration does not enable the production service catalog.

## Remaining delivery gates

- **D6 / [frontend #21](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/21):**
  the observed catalog has only a disabled placeholder and the labor-rate query returned zero records.
  Technician access and real file upload/readback are now verified as linked above.
  The designated, assigned QA job remains outstanding. Kesia/FYAG must agree service
  types/checklists; Francisco's [backend #40](https://github.com/PDePanchito/proyecto_integrado_backend/issues/40)
  tracks the API delivery. An enabled catalog and an agreed applicable test rate are still required.
  Backend #53 is integrated and deployed. Full sheet acceptance, including linked evidence,
  approval, retry/cost effects, management consultation, immutable correction and visual QA,
  remains pending. Recheck prerequisites before running the ticket's six acceptance criteria.
- **D8 / [frontend #23](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/23):**
  the production create/decision contract remains outstanding, including roles, backend VAT/rounding,
  versioning and commercial prices. Coordinate delivery with Francisco; do not invent endpoints.
- **D10 / [frontend #25](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/25):**
  the production receivables/payment contract remains outstanding and depends on D8.
  Agree authorized roles, duplicate-payment handling and overpayments before implementation.
- **Full MVP:** use the dependency list and criteria in #29 to verify materials, costs/closure,
  budgets, purchases, payments, audit and exports. Existing screens, health responses and
  merged PRs do not by themselves satisfy those flows. Link real evidence to each story.

Keep #29 open until its full published flows, reload persistence, issue-linked evidence,
critical-error review and final Francisco review are complete. Record limitations explicitly.
