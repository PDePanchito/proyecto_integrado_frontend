# Service-sheet drafts (MVP-D6)

This slice follows the [delivered D6 contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/cb6b98b7/docs/service-sheets-api-contract.md).
The adapter reads scoped 20-row pages and full current versions, creates minimal
empty drafts, and updates only description/hours with the logical `expectedVersion`.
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
capture signatures, link evidence, select materials, or create correction versions.
Those remain separate integrations; D6 is not complete. Real API/R2/device acceptance
has not been established by the simulated adapter tests.
