# Private files for service sheets (MVP-D6, first slice)

The files adapter follows the delivered [B5 contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/4a6545293dd7dc9e4dbeef1a881bda0dc3d8868b/docs/files-api-contract.md).
The job detail now opens a HeroUI photos/files panel on demand for technicians,
supervisors and management. Finance, warehouse and reader do not see this entry.
The server remains authoritative for job assignment and per-file authorization.

`createFilesApi().prepareUpload({ file, slot, jobId? })` captures immutable bytes,
context and one upload UUID. Call the returned `send(signal)` again after an
uncertain result; keep that operation instead of preparing a new upload. Each send
builds fresh multipart data with the same bytes and UUID. The server deduplicates
concurrent/repeated submissions. There is no automatic retry or offline queue.
Keep the operation in memory until resolved; it is not persisted across reloads.

Only the server confirms storage. The adapter checks the complete metadata,
kind/slot/MIME consistency, limits, timestamps, upload status and Location before
returning success. `getFile(id, signal)` reads current metadata; an upload replay
returns its original snapshot, which may predate later linking or approval.
The adapter never compares the stored checksum to original photo bytes because
the server can transform the photo. Binary format detection remains authoritative
on the server; browser MIME and filename are not evidence of a valid image.

Requests use same-origin cookies, no-store, redirect rejection and the shared
bounded HTTP client (15 seconds by default, configurable). An upload timeout is an
uncertain outcome: retry the same operation. Cancellation suppresses stale results
and stale session-expiry events. A current 401 reaches the existing session boundary.
Non-auth errors map only known status/code pairs to Spanish; raw diagnostics are
never displayed. The input cap is 8 MiB, processed photos 2 MiB; PNG/WebP signatures
and PDF documents remain uncompressed by this adapter.

## Remaining integration

The delivered [D6 contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/master/docs/service-sheets-api-contract.md)
now defines sheet drafts, checklist/service types, hours/materials, submission/idempotency,
correction versions and transactional attachment approval. Their frontend integration
remains separate from this job-files panel. B5 alone neither enforces three photos/signature completeness
nor creates or approves a sheet. No such endpoints are invented here.

The B5 document's original WorkAccessPort paragraph is stale: the current provider
in `src/jobs/default-work-access.ts` now checks active job assignments for technicians
and supervisors, with global associated-file access for management. Production
storage configuration and real API acceptance still require separate verification.

## Job evidence interface

- `listFiles(jobId, offset, signal)` reads 20 records per page, including sheet-associated
  evidence. It validates the page envelope, job scope and metadata before rendering.
  The panel binds each result to its requested job and offset. Changing pages hides
  previous links and delete actions until the matching response arrives, while
  preserving the upload selection. Retry targets the requested page; refresh returns
  to the first page and ignores superseded responses.
- Technicians can select one JPEG/PNG/WebP photo (before/during/after) or PDF at a
  time for an open job. MIME/size checks are preliminary; the server verifies bytes.
  The native file picker is triggered by a HeroUI button through React Aria FileTrigger.
  There is no signature upload control: uploading an image is not capturing client consent.
- A local object URL previews the selected photo. It is revoked on replacement,
  discard, successful storage or unmount. PDF files are not embedded. Nothing is
  persisted in browser storage or an offline queue.
- Upload starts only on explicit confirmation. While pending or uncertain, selection
  and stage stay frozen. Retry reuses exactly the same prepared operation and UUID.
  Discarding an attempted upload requires confirmation, refreshes the list and never
  deletes server data. Navigation/reload warns about the pending selection. Confirming
  navigation immediately aborts the upload and clears its preview before the destination
  finishes loading; late responses cannot update the old screen or expire its session.
  Dialogs close during session suspension without discarding the prepared operation.
  After successful storage, focus returns to the picker once it is enabled.
- Refresh lists current server metadata; it does not count job-level photos as a
  complete service sheet. Session suspension cancels requests, but the job detail keeps
  the selected bytes, preview and prepared upload UUID mounted in the hidden protected
  outlet. They become available only after session and job revalidation succeed;
  retry is explicit and reuses the same operation. A definitive job-access denial or
  revalidated closure discards the upload; a recoverable read failure keeps it hidden
  until retry succeeds. Logout/expiry removes
  protected UI and local previews. Leaving the job/session may lose an uncertain
  operation; inspect stored files before selecting the same evidence again.
- Authenticated content links use only `/api/files/:id/content` in a separate tab.
  The browser handles image display/PDF download and interrupted transfers; this slice
  does not fetch content into JavaScript, provide an in-app stored-image viewer, or
  claim a content download succeeded. No public storage URL is exposed.
- Only the author technician sees deletion for mutable files, with HeroUI confirmation.
  The server can still reject an inventory-referenced or newly approved file. Only a
  204 confirms deletion; a failed/uncertain delete retains the record and offers a read
  refresh. Repeated DELETE returning 404 is not silently treated as success.
  Closed jobs remain readable and allow author deletion of unapproved evidence per B5.

Run `yarn vite --config examples/files/vite.config.ts --port 4336` for the isolated
HeroUI demo. It uses synthetic in-memory receipts and simulates one failed request;
reload resets it. Add `?pagination` to start with 21 records and hold the second
page until "Completar página demorada" is pressed. It does not test R2, real authentication, binary validation or content
streaming. Production entry points never import this preview. Tests cover validation,
permissions, pagination, cancellation, expiry, duplicate actions and safe recovery.

Sheet drafts, three-photo/signature completeness, automatic approval, correction
versions, attachment linking and real API/device acceptance remain separate work.
No backend implementation or stock/cost mutation is included.
