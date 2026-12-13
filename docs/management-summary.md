# Management summary (MVP-D13)

Gerencia accesses the management summary at `/panel/summary` through `ProtectedSection` (`app/features/navigation/protected-route.tsx`) and `ManagementSummary` (`app/features/costing/management-summary.tsx`).

## Data sources and scope

- **Account lock notice:** keeps `AccountLockNotice` above the summary for recent authentication locks.
- **Paginated job list:** reuses `createJobsApi().listJobs` (`GET /api/jobs`) with pages of 20, status filter (`Todas`, `En proceso`, `Finalizadas`), and search by code/name/client. Rendering or paginating the list never fetches per-row costs.
- **Selected-job costing (D12) and exports (D14):** only when Gerencia selects a job from the list does the UI call `createJobCostsApi().get(id, signal)` (`GET /api/jobs/:id/costs`), aborting superseded requests when switching jobs. Once loaded, `Exportar Excel` and `Exportar PDF` download `GET /api/jobs/:id/costs/export?format=xlsx|pdf` for the selected job with session-expiry and inline error handling.
- **Navigation links:** each selected job links to `/jobs/:id` (job detail) and `/jobs/:id/sheets` (service sheets, versions, photos, and signature).

## Financial display and permission rules

- Never recalculates financial totals or receivable balances in React components; monetary strings from D12 are formatted directly.
- When `budget`, `estimatedMargin`, or `collected` report `status: "unavailable"` for the selected job, the screen displays `No disponible` with per-job availability context instead of inventing zeros or computing balances from budgets. Available values display the actual D12 strings (including valid `"0.00"` collected amounts) and label `budget.versionKey` as `ID de versión` alongside `budget.budgetKey` rather than an ordinal quote version number.
- When `realCost.partial` is `true` (`amount: null`), the screen displays `Costo parcial` along with `realCost.knownAmount`.
- Restricted to `management`. Roles outside Gerencia (`warehouse`, `technician`, `finance`, `supervisor`, `reader`) receive `Acceso restringido` at `/panel/summary` without mounting `ManagementSummary` or issuing API calls.
