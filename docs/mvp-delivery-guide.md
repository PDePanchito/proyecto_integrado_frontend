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
   history and correction workflow. For a read-only rehearsal use the existing test
   record below. Use a separate designated job for a new submission.
4. With Gerencia, open `/panel/audit`, apply the relevant record filter and inspect
   authorized events using [audit history](audit-history.md). A rendered list alone
   does not establish that a newly performed operation reached the audit store.
5. For each committed synthetic operation, reload and read the saved record from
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
This rehearsal used no declared materials. Inventory movements are a separate workflow.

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
  verify the mobile interface and evidence display, test a sheet with declared materials
  against stock before and after submission, and confirm the final business checklists.
  Keep API results and device results separate.
- **D8 / [frontend #23](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/23):**
  [Quote drafts](quote-drafts.md) covers local line editing.
  The production create/decision contract remains outstanding, including roles, backend VAT/rounding,
  versioning and commercial prices. Coordinate delivery with Francisco; do not invent endpoints.
- **D10 / [frontend #25](https://github.com/PDePanchito/proyecto_integrado_frontend/issues/25):**
  [Receivables](receivables.md) covers a local history and filter preview.
  The production receivables/payment contract remains outstanding and depends on D8.
  Agree authorized roles, duplicate-payment handling and overpayments before implementation.
- **Full MVP:** use the dependency list and criteria in #29 to verify materials, costs/closure,
  budgets, purchases, payments, audit and exports. Existing screens, health responses and
  merged PRs do not by themselves satisfy those flows. Link real evidence to each story.

Keep #29 open until its full published flows, reload persistence, issue-linked evidence,
critical-error review and final Francisco review are complete. Record limitations explicitly.
