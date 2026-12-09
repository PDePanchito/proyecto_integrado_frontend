# Job creation (D3)

`/jobs/new` is available only to management. It creates an in-progress job through
`POST /api/jobs`, using the backend D3 contract. Editing an existing job and replacing
its assignments are separate follow-up slices.

## Selection and validation

- Select an existing client by legal name/RUT and an active supervisor by display name.
- Technicians are optional, distinct active accounts, with at most 100 selected.
- Client choices use `GET /api/clients`; account choices use `GET /api/accounts/assignable`.
  Search is explicit, trimmed and limited to 100 characters. Pages contain 20 choices.
  Selected records remain selected across searches and pages.
- The client adapter projects only ID, legal name and RUT for selection. No contact
  information is rendered. Client search fallback retains the existing adapter behavior.
- Required code, name, location and planned dates reuse the shared D3 validator.
  Code is immutable after creation; equal start/end dates are valid.
- The backend rechecks client availability and account eligibility transactionally.
  Field rejections allow correcting the selection before a new attempt.

## Submission and recovery

Each valid attempt gets a UUID `Idempotency-Key`. A synchronous guard prevents double
submission. A network failure, timeout, server failure or invalid success response
locks the original data and offers an explicit retry with the identical key and body.
There is no automatic mutation retry. A definite validation rejection permits edits
and a new key; a taken code offers a link to search for the existing job.

Success provides a link that fetches the current job detail; a replayed receipt is
not treated as a fresh representation of the job. Drafts and request keys stay in
memory. Leaving a dirty form asks for confirmation; reloading warns before losing
it. Leaving during an uncertain submission warns to search the code before recreating.
Session expiry unmounts the form, and a suspended session cannot submit.

## Preview and acceptance

The loopback-only jobs preview provides synthetic client choices alongside the D3
mock. It never forwards lookup or mutation requests to production. Production bundle
checks must continue excluding preview fixtures even when `OMEGA_JOBS_MOCK=1`.
Browser evidence and automated tests validate this slice with synthetic data; real
API acceptance and full D3 integration remain separate checks.
