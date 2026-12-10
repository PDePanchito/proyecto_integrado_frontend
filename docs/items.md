# Item catalog module (MVP-D2)

This module follows the delivered [items API contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/master/docs/items-api-contract.md)
(implemented in [backend PR #39](https://github.com/PDePanchito/proyecto_integrado_backend/pull/39)) and the
[inventory API contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/master/docs/inventory-api-contract.md)
for read-only warehouse stock. It reuses the B4 client module's structure, shared HTTP client,
`LabeledField`, `RecordTable`, `CollectionFeedback`, and `ConfirmAction`.

## Routes, permissions and contract

- `/items` lists items with `GET /api/items?q=...&isActive=true|false&limit=20&offset=0`
  (code, name, unit, location, thresholds, status, `currentListPrice` for Management, and read-only
  warehouse stock joined by `itemId` when a warehouse is selected).
- `/items/new` sends `POST /api/items` and requires `201`.
- `/items/:id` loads `GET /api/items/:id` and read-only stock from
  `GET /api/inventory/balances?warehouseId=:warehouseId&itemId=:id`.
- `/items/:id/edit` sends `PATCH /api/items/:id` with `expectedVersion` (not `version`) and
  omits `itemCode`, which is immutable after creation (`400 ITEM_CODE_IMMUTABLE` if sent).
- There is no `DELETE`. Management deactivates or reactivates an item from detail using
  `PATCH /api/items/:id` with `{ expectedVersion, isActive: false | true }`.

| Role | List & detail | `currentListPrice` in API | Create / Edit / Deactivate |
| --- | --- | --- | --- |
| `management` (Gerencia) | Yes | Yes | Yes |
| `warehouse` (Bodega) | Yes | Omitted by API | No (`403`) |
| `finance`, `supervisor`, `technician`, `reader` | No (`403`) | Never | No (`403`) |

## Warehouse stock selector (read-only)

- Warehouses load from `GET /api/inventory/lookups?kind=warehouses`.
- When there is only one warehouse, it is selected automatically; there is no assumed primary
  warehouse or aggregate cross-warehouse stock.
- Detail and list read balances via `GET /api/inventory/balances` and join by `itemId`, defaulting
  to `"0.000"` when an item has no balance row in the selected warehouse.
- The item form never renders or submits stock fields (`stock`, `quantity`, `balance`, `balances`,
  `initialStock`, `warehouseId`). Stock only changes through D4 movements.

## Validation, precision and errors

- `itemCode` (create only): trimmed and uppercased, 1–40 chars matching `^[A-Z0-9][A-Z0-9_-]{0,39}$`.
- `name`: required trimmed nonblank text, max 200 chars, no control characters.
- `unit`: `UN` or `M` (cannot be changed on PATCH once referenced by inventory movements/counts).
- `currentListPrice`: required on create (Management only), nonnegative decimal string with at most
  2 fractional digits (`numeric(18,2)`), zero allowed. Kept as string without float rounding.
- `minimumStock`, `criticalStock`: optional (default `"0.000"`), nonnegative decimal strings with at
  most 3 fractional digits (`numeric(18,3)`), enforcing `criticalStock <= minimumStock`.
- `location`, `description`: optional nullable text, max 80 / 500 chars; blank trims to `null`.
- Server errors map to Spanish feedback: `409 ITEM_CODE_TAKEN`, `400 ITEM_CODE_IMMUTABLE`,
  `409 VERSION_CONFLICT` (preserves draft, disables overwrite, links to current ficha),
  `429 RATE_LIMITED`, `400 VALIDATION_FAILED` (including `criticalStock/OUT_OF_RANGE`,
  `unit/OUT_OF_RANGE`, and unexpected stock fields), `401 SESSION_REQUIRED`, and `403 FORBIDDEN`.

## Verification

Run `yarn typecheck`, `yarn lint`, `yarn test`, and `yarn build`. Unit and integration tests cover
validation rules, decimal comparison without float rounding, role permissions, Warehouse price
omission, read-only stock joins and warehouse preselection, immutable `itemCode` on PATCH,
duplicate code (`409 ITEM_CODE_TAKEN`), version conflicts (`409 VERSION_CONFLICT`), and session
teardown (`401`).

## QR search and stock alerts (MVP-D7)

- `/search` exposes camera QR scanning (`BarcodeDetector` with `jsqr` fallback) and manual code
  entry for `management` and `warehouse`. Other roles receive access denial without API requests.
- QR payloads contain plain-text `itemCode` (e.g. `ART-001`), never URLs, JSON or internal IDs.
  Manual entry trims surrounding spaces and uppercases before validating `^[A-Z0-9][A-Z0-9_-]{0,39}$`.
- Lookup uses `GET /api/inventory/balances?warehouseId=...&itemCode=...` followed by `GET /api/items/:id`
  with the returned `itemId`. Partial catalog search (`q`) is never used. Scanning is strictly
  read-only and never sends mutations.
- Stock alerts compare exact 3-decimal `BigInt` values (`<=`, evaluating critical before minimum):
  - `stock === 0.000`, `minimumStock === 0.000` and `criticalStock === 0.000` -> `Crítico / sin stock`
  - `stock <= criticalStock` -> `Crítico`
  - `stock <= minimumStock` -> `Bajo`
  - `stock > minimumStock` -> `Normal`
- Alerts appear in `/items`, `/items/:id`, and `/search` only when balances for the currently
  selected warehouse finished loading cleanly (loading/error states never fall back to `0.000`).

