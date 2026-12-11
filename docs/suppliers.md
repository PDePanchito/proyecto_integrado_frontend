# Supplier module

This module follows the proposed [suppliers API contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/247362b4d28a911303a4d16c813d0b50bdfd2904/docs/suppliers-api-contract.md)
([backend PR 36](https://github.com/PDePanchito/proyecto_integrado_backend/pull/36); implementation in
[backend PR 37](https://github.com/PDePanchito/proyecto_integrado_backend/pull/37)). It reuses the client module's structure, HTTP client, RUT and contact
validation, form fields, table, confirmation dialog and feedback components. Local setup is the same as in
[clients](clients.md): `OMEGA_LOGIN_ENABLED=true yarn dev` with `OMEGA_API_ORIGIN` pointing to an API that has the
supplier migration and `SUPPLIER_BANK_DATA_KEY` configured.

## Routes and permissions

- /suppliers lists suppliers with GET /api/suppliers?limit=20&offset=0 (code, legal name, RUT, payment days, status).
- /suppliers/new sends POST /api/suppliers and requires 201.
- /suppliers/:id loads GET /api/suppliers/:id; /suppliers/:id/edit sends PATCH with the loaded version and requires 200.
- Finance deactivates or reactivates from the detail with PATCH {isActive, version}. There is no delete.

| Role | List and detail | Bank data | Create | Edit |
| --- | --- | --- | --- | --- |
| Finance | Yes | Yes | Yes | All fields except the code |
| Management | Yes | No | No | Contact only |
| Warehouse | Yes | No | No | No |
| Supervisor, Technician, Reader | No | No | No | No |

The API removes `bankAccount` from responses for roles other than Finance; the screen only shows the bank
section when the key is present. Lists never include bank data. A Finance edit resends the bank account only when
it changed or was removed, so ordinary edits do not transmit the account number again. Management PATCH contains
only contact and version. The screen hides actions the role cannot use; the API enforces every permission.

## Validation and errors

validateSupplier mirrors the API rules: code 1–40 characters (letters, digits, `-`, `_`; uppercased; create only),
RUT with verifier, legal name and business line up to 200, payment days as an integer 0–365 (0 means cash),
payment terms up to 500, the client contact rules, and an optional bank account with bank (100), type (corriente,
vista or ahorro) and number (spaces removed, uppercased, 4–30 letters, digits or hyphens). The first invalid
field receives focus. Server details map to Spanish messages beside each field: duplicate RUT and duplicate code
are reported separately, and the draft is kept. VERSION_CONFLICT keeps the draft, blocks another save and links
to the current ficha. A failed (de)activation keeps the detail and asks the user to reread it.

## Verification

Run yarn typecheck, yarn lint, yarn test and yarn build. Tests cover response decoding, payloads per role and
mode, error mapping, permissions per role, create/edit/duplicate/conflict flows, deactivation and session
teardown. Browser QA uses the backend branch with disposable PostgreSQL and MongoDB databases and V1 synthetic
data (PRV-01, 66.666.666-6).
