# Client module

This module follows the delivered [backend contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/a0ae0e4e7cdd927875d1b1f87ec3d47d8cbbb4b0/docs/clients-api-contract.md).
Run Node from .nvmrc and Yarn 1.22.22. Enable login with `OMEGA_LOGIN_ENABLED=true yarn dev`;
set `OMEGA_API_ORIGIN` to the running API (default http://127.0.0.1:3000).
Use the same-origin /api proxy and HTTPS for the secure session cookie. Apply the delivered
backend migrations and provision a synthetic Finance or Management account for local QA.
Starting the frontend alone does not provision an API or a session. No mock directory is exposed.

## Routes, permissions and contract

- /clients lists complete records using GET /api/clients?limit=20&offset=0. Numbered pages map to offsets; there is no search or custom sort.
- /clients/new sends POST /api/clients and requires a 201 response.
- /clients/:id loads GET /api/clients/:id. IDs must be positive PostgreSQL integers without leading zeroes.
- /clients/:id/edit sends PATCH /api/clients/:id with the loaded version; success is 200.
- Finance may confirm deletion from detail: DELETE /api/clients/:id with only version. Success must be 204.

Finance can read, create, edit and soft-delete. Management sees the complete record, including
payment terms, but edits contact only. Its PATCH includes only contact and version; readonly
identity/address fields are neither validated for that operation nor submitted. Warehouse,
Supervisor, Technician and Reader cannot access this directory. The API enforces authorization.

ClientInput defines RUT, legalName, businessLine, one address, one contact, optional representative
and paymentTerms. Client adds id, partyId, version, createdAt and updatedAt; none are editable.
The adapter validates required response shapes, nullable fields and metadata. List envelopes
must match the requested limit/offset. Creation may reuse an existing business party, so the
subsequent detail shows the identity returned by the API, not assumed submitted values.

## Validation and persistence

validateClient trims fields, clears empty optional inputs to null and requires a contact name
plus an email or international phone. It follows the API limits, including name 150, address 250,
identity 200 and payment terms 500. RUT requires a hyphen, valid verifier and no leading zeroes;
dots and whitespace normalize as in the backend. Control characters are rejected before trimming.
Representative is optional, and its RUT can be null. Phone spaces normalize to an international
+ prefix and 8–15 digits. Local validation assists users; server validation is authoritative.

ClientRoute owns abortable reads, discards older responses, refreshes the current page explicitly
and restores heading focus after session verification without interrupting an active field.
ClientForm and ClientDetail own their pending writes. Repeated submission is blocked; success
navigation waits for a valid response. SessionBoundary clears protected data on 401, expiry or
logout. Drafts remain in memory, never browser storage.

## Errors and recovery

HTTP status takes precedence over a misleading error body. Known indexed validation details
map to Spanish field feedback. Duplicate RUT is 400 VALIDATION_FAILED/rut/DUPLICATE, including
deleted clients; no existing-record ID or link is invented. VERSION_CONFLICT preserves an edit
draft, disables overwrite and opens the current record separately for review. Server, transport
and malformed-response failures explain that a write may need checking before another attempt.
DELETE requires explicit confirmation, preserves the detail on CLIENT_IN_USE and never retries
a stale/uncertain deletion automatically; the user must reread the record. Soft deletion keeps
history and prevents reusing the RUT. This frontend exposes no hard delete or restore.

## Verification and example use

Run yarn typecheck, yarn lint, yarn test and yarn build. Tests cover transport/schema validation,
permissions, contact-only payloads, field limits, races, refresh, duplicate/conflicting changes,
confirmed deletion and session teardown on read/save/delete. Browser QA uses the delivered API
and an isolated migrated PostgreSQL database with synthetic accounts, clients and a test FK.
Verify keyboard navigation, mobile layouts, both themes, offline recovery, 503, stale edits and
deletes, associated-record rejection and durable audit events. Audit delivery to MongoDB and
the deployed proxy require separate verification; local UI success does not establish delivery.

New modules should reuse the shared HTTP client, form fields, table, confirmation dialog and
feedback components, while defining their own DTOs, permission rules and validation. Backend
transactions, unique RUT constraints, record relations and audit outbox remain server-owned.
