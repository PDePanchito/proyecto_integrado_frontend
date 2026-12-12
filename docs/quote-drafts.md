# Quotes (MVP-D8)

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

## Integration pending

- MVP-D8 (HU-19 and HU-20) needs the API contract for draft persistence and submission,
  immutable version snapshots, authorization, decision history, concurrent decisions
  and authoritative totals, tax, precision and rounding.
- MVP-D3 (HU-13) needs an agreed contract for linking an approved quote to a job
  and its customer, including how to change an existing link.
