# Accounts receivable rehearsal (MVP-D10)

Run `yarn preview:components` and open `/receivables.html` on the local Vite server.
The example uses synthetic documents and a fixed business date of December 12, 2026.
All changes, including retry receipts, are in memory and disappear on reload.

1. Check FV-1041 under **Vencido**. Open its history to compare the CLP 100,000
   document, CLP 30,000 payment and CLP 70,000 balance. FV-1042 starts pending.
2. Choose **Nuevo documento**, select a client and optionally one of its jobs.
   Enter a new number, 100000 and a due date. A positive balance is overdue only
   when its due date precedes the example date.
3. Register a payment of 30000 with a date and reference. Check **Simular pérdida**
   before submitting. Use **Reintentar el mismo envío** and check that a single
   payment appears and the balance is CLP 70,000. The demo attributes it to Finanzas Demo.
4. Check that zero and amounts above the balance cannot be submitted. Pay the exact
   remainder and filter by **Pagado**. Reopen the payment history.

## Reuse for supplier payables (MVP-D11)

Keep the amount and outstanding balance separate, including for documents with no
payments. Pass a canonical two-decimal balance to `PaymentEntry`. Keep the component
mounted for one document and use `onLockedChange` to prevent abandoning an uncertain
operation. Map `PaymentSubmission` through an adapter. Confirm only after a matching
receipt. An uncertain result must retain the original fields and key. After confirmation
refresh the current balance, status and dated payment history with actor and reference.
D11 needs its own supplier and document rules.

## Integration pending

Only the example simulates writes and computes balances. This UI makes no financial
API calls. The server must own access, author, decimal precision, business dates, receipt
replay, concurrency and atomic balance updates. Confirm the contract, client and job
scope, D8 dependency, document identity and overpayment policy before enabling writes.
The example blocks overpayments. It does not establish real idempotency or persistence.
