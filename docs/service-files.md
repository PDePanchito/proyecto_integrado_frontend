# Private files for service sheets (MVP-D6, first slice)

The files adapter follows the delivered [B5 contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/4a6545293dd7dc9e4dbeef1a881bda0dc3d8868b/docs/files-api-contract.md).
It provides upload preparation and metadata reads. No screen uses it yet.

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

D6 still needs its backend contract for sheet drafts, checklist/service types,
hours/materials, submission/idempotency, correction versions and transactional
attachment approval. B5 alone neither enforces three photos/signature completeness
nor creates or approves a sheet. No such endpoints are invented here.

The B5 document's original WorkAccessPort paragraph is stale: the current provider
in `src/jobs/default-work-access.ts` now checks active job assignments for technicians
and supervisors, with global associated-file access for management. Production
storage configuration and real API acceptance still require separate verification.

Later slices will add file listing/content, linking/deletion where required and
HeroUI upload controls. No public/signed storage URLs, backend changes, sheet workflow,
client-side image processing or visible interface are included in this slice.
