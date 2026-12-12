# Quote drafts (MVP-D8)

Run `yarn preview:components` and open `/quotes.html` at the URL printed by Vite.
The fictional customer and linked job start with one material and one labor line.
Edit the description, quantity and unit price, then add and remove lines of both
types. Use the theme control to inspect the same draft in light and dark mode.
Reloading resets the draft.

The preview keeps inputs in memory as draft text. It does not calculate totals,
persist changes, or call production routes.

## Integration pending

- MVP-D8 (HU-19 and HU-20) needs the quote API contract for persisted drafts,
  versions and approvals, plus authoritative totals, tax, precision and rounding.
- MVP-D3 (HU-13) needs the agreed contract for associating a quote with a job and
  its customer. The displayed association is a preview fixture.
