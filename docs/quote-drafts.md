# Quotes (MVP-D8)

## Finance workspace

Sign in as Finance, open **Obras**, select a job and choose **Gestionar presupuesto**.
The route `/jobs/:jobId/budget` loads the authorized job and the budget by reference job.
A finalized job is read-only. The [D8 API](https://github.com/PDePanchito/proyecto_integrado_backend/blob/master/docs/job-budgets-api-contract.md)
owns totals, revision checks and decision timestamps. Financial requests contain no browser totals.
For a synthetic open job, save 2.5 units at 12000.01 and 3 hours at 18000 with a 10% discount.
Check net 75600.03, VAT 14364.01 and total 89964.04 after reload.

Mark the saved draft as sent only after delivering it through the normal channel.
Record the customer decision and give a reason for rejection. Explicitly link the approved
version, return to the job and verify its budget ID. A new draft or approval preserves
the earlier link until Finance replaces it. Linking also checks the current version again
before the editor becomes available.

The editor holds unsaved fields in memory for the current verified session and job. The
fields are hidden during revalidation and restored when the same draft revision returns.
If the server revision has changed, compare the retained edits with the current version
before choosing **Descartar mis cambios**. If a write cannot be confirmed, refresh the
budget and compare the current revision before retrying.

The history initially loads the current version and the approved and linked versions.
Selecting an earlier version loads its details and status. A historical read failure can
be retried in the history without interrupting the current version.

## Standalone preview

Run `yarn preview:components` and open `/quotes.html` at the URL printed by Vite.

1. In **Borrador**, edit a line or add a material and a labor line. Switch to
   **Historial y decisión** and back to check that the draft is preserved.
2. In the history, compare the fixed lines and totals for both versions. Version 1
   was approved and is the example job's existing reference. Version 2 starts sent.
3. Approve version 2 and check its decision actor and date. The job still references
   version 1. Reload to try rejection, enter a reason and check that it appears with
   the rejected version. Use **Tema** to inspect both themes.

The separate draft and decisions reset on reload. Draft lines do not produce totals
or submitted versions. Historical totals, actors, dates and the job link are synthetic
display fixtures. The preview makes no API calls and ships outside the application.
