# Accounts receivable preview (MVP-D10)

Run `yarn preview:components` and open `/receivables.html` at Vite's local URL.
Open FV-1041 and check that the CLP 100,000 overdue document shows a CLP 30,000
payment and a CLP 70,000 balance. Filter by Pendiente and check the empty history shown on FV-1042.
The fixtures represent a fixed snapshot on December 12, 2026. Amounts, balances
and dates are supplied as Chilean display strings. This preview performs no calculations,
registers no payments and contacts no API.

## Read pattern for supplier payables (MVP-D11)

Use a document-led list with the supplier, job when available, document amount,
authoritative balance, due date and status visible before opening payment history.
Show the date, amount, reference and recorder for each payment under its document.
Include an explicit empty history. Keep fixture data in the preview and pass a
typed read model into the presentation component so a future adapter can take
over without changing the list behavior.

## Integration pending

Confirm D10's read scope and API contract, including authorization, pagination,
document and payment fields, CLP precision, and source of balances and statuses.
Before wiring payment registration, confirm validation errors, concurrency and
backend idempotency and receipt replay. The backend must apply each payment to its
document and update the balance
and payment history atomically. Agree on the overpayment policy before enabling any such action. This local slice issues no transactions.
