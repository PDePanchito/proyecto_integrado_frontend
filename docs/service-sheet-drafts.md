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

## Evidence selector and client signature

The separate HeroUI “Fotos y firma” panel opens only after work fields are saved.
It paginates the job files and offers only the author's mutable photos that are
unbound or attached to the current version. Selection survives page changes.
Saved evidence metadata must match the author, job, version and kind before any
content link is shown. Content links use the authenticated API; storage URLs and
keys never enter the UI. Upload job photos from the job-files screen (PR #55).

Client signatures use a responsive pointer canvas with HeroUI actions. Only a
completed, nonempty drawing can be encoded as PNG. Cleaning, cancelled strokes,
multiple pointers and delayed encoding callbacks are handled explicitly. There is
no typed-name substitution. Users who cannot draw can keep a draft; an alternative
signature workflow still needs a business decision. Drawing is memory-only.

“Almacenar firma” stores bytes with B5 and a stable upload UUID. A failed or
interrupted upload retries the same bytes and UUID, never an automatic replacement.
The UI distinguishes stored-but-unselected, selected and saved evidence. Only
“Guardar selección de evidencias” binds confirmed IDs to the sheet. Incomplete
drafts are allowed. Removing selection or discarding an uncertain upload never
deletes storage. An uncertain PATCH or revision conflict requires confirmed reload.

Session suspension hides evidence and portals until job and sheet reads revalidate;
selected photos and completed strokes remain in memory. Authorization loss clears
protected work. Confirmed departure aborts uploads immediately, even while the
next route loads, and late responses cannot expire the current session. Read-only
roles and closed jobs have no mutation controls. Submission and history are described below; real-storage acceptance remains pending.

Local QA uses the real route/session boundary with synthetic in-memory API data.
The preview supports an intentionally failed signature upload and carries a marker
that the production bundle check rejects. Browser checks cover selection, real
canvas PNG capture, explicit upload retry and save, light 390px and dark 320px
layouts, plus desktop interaction. Physical devices, screen readers and the real
API/R2 remain pending integrated acceptance.


## Submission and automatic approval

“Revisar y enviar” opens only for a saved technician draft on an open job. The
HeroUI summary shows stored work/checklist, hours, materials and evidence links.
It lists every known missing requirement: enabled type/checklist, required answers,
description, non-null hours, three photos and a signature. Zero hours and empty
materials remain valid under the current contract. The backend rechecks active
materials, ownership, scope, storage and the applicable labor rate.

Confirmation prepares one operation with a captured sheet revision and UUID.
POST `/service-sheets/:id/submit` sends exactly `{expectedVersion}` and accepts
only HTTP 200 with an unchanged signed payload, the same concrete version and
history IDs, a single logical revision increment, automatic origin and synchronized
submission/approval timestamps. Original microsecond timestamps are retained.
The screen announces approval only after this validated response. Approved work
and evidence become read-only; no job closure or inventory mutation is requested.

Unknown failures, invalid receipts, timeouts and session interruptions retain the
same body/key for an explicit retry. A confirmed readback discards the local
attempt only after warning that the operation may already have completed. Known
validation errors preserve the draft and identify safe field groups; no server
values/diagnostics are displayed. A missing rate directs the user to Gerencia.
Revision/state conflicts require readback. An existing attempt can replay its
receipt after job closure; it never starts a new submission on a closed job.

Confirmation portals hide throughout session/job/sheet revalidation. Confirmed
route departure cancels immediately, including when the destination is still
loading. Late 401 replies cannot terminate the new session. Real authorization
loss clears the protected workflow. This is in-memory retry support, not an offline
queue or persistence across browser reloads.

QA: contract and real-route tests plus a synthetic browser run cover missing
requirements, lost responses, explicit receipt replay, rate rejection, confirmation,
read-only approval and both themes. CSS widths 320/360/390/768/1280/1440 show no
horizontal overflow. Screenshots use synthetic API data; real API/R2 acceptance,
physical devices, screen-reader software and 200% zoom remain pending. The real
service catalog must be enabled and Gerencia must configure an applicable rate
before integrated approval acceptance. History/correction behavior is described below.

## Version history and corrections

“Historial y correcciones” opens after local changes are saved. A HeroUI selector
shows current and historical versions; historical GET responses must match the
selected sheet, version number and predecessor. Switching selection immediately
removes the preceding result. Failed/denied reads never expose another version's
evidence. Checklist labels require the exact saved type/version; missing historical
definitions display stored IDs with an explanation rather than reinterpreted labels.

Only the technician author on an open job can confirm a correction of the current
approved version. POST `/service-sheets/:id/corrections` sends exactly
`{expectedVersion}` with one captured UUID. The 201 receipt and Location must identify
a new linked draft, one logical revision increment, copied work/checklist/materials,
empty photos/signature and reset approval fields. The original remains immutable.
The UI explains that a current draft temporarily removes this sheet's approved hours
from job calculations. No stock, costing or job-closure endpoint is called.

Unknown failures retain the same correction for explicit retry, including replay
after closure. Conflicts require confirmed readback even when returning to the editor.
Success also reads the current sheet/job before enabling editing: a replayed receipt
may be older than the server's current state. Session suspension hides portals,
authorization loss clears protected state, and confirmed departure cancels immediately.

Local coverage includes strict receipts, permissions, foreign/malformed history,
stale reads, missing definitions, delayed selection/revalidation, lost responses,
conflicts, terminal denial, closed-job receipt replay and fresh evidence requirements.
Synthetic browser QA covers creating a correction and reading both versions, Enter/
Escape, light/desktop and dark/mobile, and reflow at 320–1440px. Real API/R2, real D12
cost effects, physical devices, screen-reader software and 200% zoom remain pending.

## Grouped saved evidence

The evidence editor follows [backend #53](https://github.com/PDePanchito/proyecto_integrado_backend/pull/53)
at `0974905`: `GET /api/service-sheets/:sheetId/versions/:versionId/evidence` reads all
saved photo/signature metadata in one request, including an empty selection. It no
longer requests metadata individually. The photo picker still pages through available
job photos separately; content links keep using the authenticated Files endpoint.

The decoder checks the exact envelope, logical revision, sorted unique IDs, kinds,
file metadata, job, author, version binding and approval protection. A revision
mismatch locks editing and requires confirmed sheet/job readback, including when
returning to the draft. Deleted saved files may be omitted by the backend: the UI
identifies missing IDs/signature, keeps available metadata and allows the author to
explicitly save a corrected incomplete draft. Revalidation removes missing saved
files while retaining unsaved choices; no automatic PATCH is sent. Unknown or foreign
files are rejected, not treated as omissions. Backend #53 is integrated and deployed
as of December 12, 2026. Real API acceptance remains pending; local fixtures do not establish it.

Add `?missingEvidence` to the isolated sheets preview to simulate a saved photo
and signature omitted by the grouped endpoint, then explicitly save the remaining
selection. These omissions are synthetic, not storage deletions.

## Combined job-files and sheet workflow

The integration branch combines the approved job-file panel (#55) with the sheet
workflow (#63). Both routes retain their existing HeroUI components, permissions
and departure guards; the shared Files adapter includes list, upload, metadata and
delete operations without duplicating either implementation.

Four route-level composition tests exercise actual UI actions across both modules:

- Upload three job photos, capture/store a signature, explicitly bind the evidence,
  recover a lost approval response with the same key, inspect protected files, and
  create/read a correction that cannot reuse the original evidence.
- A stored PDF does not count as a third photo; two bound photos block submission.
- Cancelling departure retains an unuploaded selection; confirmed departure does
  not create an upload or sheet write.
- Deleting a mutable selected photo in the job exposes the missing reference on
  the sheet; only explicit saving removes that reference.

Run the isolated preview with `yarn vite --config examples/sheets/vite.config.ts`
and open `?workflow` to start on the job with no stored files. The work/checklist
fixture is already filled. Upload photos in the job panel, follow its service-sheet
link, select the photos, draw/store the signature, save and submit. The response-loss
buttons permit explicit retry checks. Reloading resets all synthetic data. The
preview does not use R2, and its responses are not backend acceptance tests.

Uploads use the current version’s synthetic clock, keeping file creation before
approval even when the machine date differs. Three preview HTTP regressions cover
clocks before/after the fixture date and fresh evidence in a second approved version.

Use `?workflow&seedPhotos` when a native file picker is unavailable. This opt-in
scenario seeds three photo metadata records per version, without selecting them or
providing a signature. Corrections receive new IDs and timestamps; replaying the
same correction does not seed twice. The visible notice explicitly excludes file
selection and upload. This fixture has no photo bytes or authenticated content
server and must not be used to claim content delivery or storage acceptance.

Combined visual QA in Edge: select three seeded photos, draw/store a synthetic
signature, save evidence, recover a lost approval response, inspect four protected
files without delete actions, and create a linked correction. The new draft starts
with zero photos/no signature and cannot submit; only fresh photo IDs are offered.
Escape cancels the correction dialog and restores focus; Enter reopens it.
Captured layouts: dark 390 × 844 emulation and light 1280 × 900. Physical devices,
camera/native picker, real uploads/content delivery, screen readers, 200% zoom and
other viewport sizes were not covered in this combined run. A browser permissions
policy warning about `unload` was visible; no clean-console claim is made.

Backend #53 is integrated and deployed as of December 12, 2026. Real acceptance
still requires designated synthetic accounts/job, an enabled real service catalog,
an applicable labor rate and verified private storage. This in-memory scenario does
not validate persistence, actual labor accounting, stock or authoritative backend authorization. D6 remains in
progress.
