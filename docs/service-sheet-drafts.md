# Service-sheet drafts (MVP-D6)

This slice follows the [delivered D6 contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/cb6b98b7/docs/service-sheets-api-contract.md).
The adapter reads scoped 20-row pages and full current versions, creates minimal
empty drafts, and updates draft fields together with the logical `expectedVersion`.
Technicians write their own assigned sheets; management and supervisors read their
server-authorized scope. Finance, warehouse and reader are excluded.

Decoders reject invalid or mismatched IDs, authors, pagination, immutable-version
relationships and lifecycle timestamps. Hours remain exact decimal strings with
three fractional digits; PostgreSQL timestamps retain microseconds. Unknown fields,
including private extra data, are not propagated to the interface.

Minimal creation keeps one UUID and `{}` body for explicit retry after an uncertain
response. PATCH has no idempotency receipt: after a conflict or uncertain response,
read the sheet again and let the user reconcile. Only validated responses confirm
storage. No automatic writes, inventory changes or offline queue are introduced.
Current 401 responses expire the session; cancellation suppresses stale responses,
including late 401s. Requests use the bounded shared HTTP transport and private cookies.

The production catalog still contains a disabled placeholder. It must never be used
as a real service choice. Minimal drafts and basic editing can proceed while FYAG
confirms service types/checklists. This slice does not submit or approve a sheet,
capture signatures, link evidence, or create correction versions.
Those remain separate integrations; D6 is not complete. Real API/R2/device acceptance
has not been established by the simulated adapter tests.

## Draft workspace

The job detail links to `/jobs/:jobId/sheets` for technicians, supervisors and management.
Only the assigned author technician can create or edit an open job's drafts; approved
sheets and closed jobs remain read-only. Creation retries retain the same UUID until
success or explicit abandonment. Description and exact decimal hours can be incomplete;
blank values become null. Saved revisions chain without overwriting unrelated fields.

Session suspension hides the complete workspace and dialog portals while preserving
local values. Revalidation refreshes job access and the sheet; a newer revision or an
uncertain PATCH locks saving until a confirmed reload. Actual expiry, changed identity,
role or session, and access denial discard protected state. Route departure, local back
and browser unload warn about unsaved/uncertain work. No automatic retry of PATCH.

Run `yarn vite --config examples/sheets/vite.config.ts --host 127.0.0.1 --port 5189`
for an isolated synthetic browser preview. It uses the real route/session/components,
but its single in-memory sheet is a UI fixture, not backend acceptance evidence.
Evidence binding, signature, submission and correction/history
workflows remain separate D6 slices. This UI neither sends nor approves a sheet.


## Checklist and materials

The editor reads `/service-sheet-options`, including the complete versioned service
catalog and a paginated material projection (20 rows, name/code search). Only enabled
service types are selectable. The synthetic preview catalog is confined to testing;
the production placeholder stays disabled. Unknown or older checklist versions display
stored answers without applying a newer definition. Changing/clearing a type requires
confirmation and explicitly replaces its pair and answers; unrelated fields stay intact.
Missing and unchecked required answers remain valid in drafts.

Materials use only ID/code/name/unit from this endpoint, never `/items`, prices or stock.
Selections survive searches and pagination; unavailable historical IDs remain visible
with their stored units and quantities. Removing a line is a local draft edit until Save.
Quantities are positive decimal strings with at most 15 integer and 3 fractional digits
for both UN and M. Duplicate IDs are rejected; normalized no-ops do not send a PATCH.
Saving checks the complete returned work projection and preserves evidence fields.
Registration does not consume inventory. The server remains authoritative for active
materials, unit consistency, assignment, job closure and concurrent revision checks.

Options revalidate with the session. A changed catalog locks saving until a confirmed
sheet reload, and access denial clears protected work. Search responses from cancelled
requests cannot replace newer results. Dialogs and selections hide during suspension.
The local preview uses an explicitly synthetic enabled service; enabling real business
types still requires the FYAG mapping and backend catalog delivery.


## Version evidence adapter

`createSheetsApi().updateEvidence(scope, current, { photos, signature }, signal)`
saves the selected stored-file IDs with the logical `expectedVersion`. Photo IDs
are sorted numerically, matching the backend response and its order-insensitive
no-op comparison, without changing the caller’s array. It reuses
strict PATCH receipt validation and preserves every unrelated draft field. Metadata
must identify the sheet author's files on this job, unbound or already bound to the
current **version ID**, mutable and of the expected kind. PDFs do not count as photos;
a signature must be a stored PNG/WebP signature, not an ordinary photo or typed name.
The API remains authoritative for current authorization and actual object existence.

Empty photos, fewer than three photos and a null signature remain valid for drafts.
The adapter neither submits nor approves the sheet. Uploads still use B5 with jobId;
never send sheetId in multipart. D6 PATCH binds previously unbound files atomically.
Clearing a selection does not detach/delete storage or release its version context.
A correction cannot reuse predecessor evidence. After an uncertain PATCH, reload the
sheet before deciding whether to save again; this adapter does not automatically retry.

This slice is transport/validation only. A HeroUI evidence picker, capture of client
signature, submission and correction/history UI remain pending. No new production
screen or real-storage acceptance is claimed by these adapter tests.
