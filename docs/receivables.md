# Accounts receivable rehearsal (MVP-D10)

## Finance workspace

Open **Cobros** at `/panel/collections` as Finance. Register a unique document number
for an active client and, optionally, one of its jobs. Use an isolated test job and
a due date before today in Santiago. Register 100000, pay 30000, reopen the document
and reload. Expect one payment, 70000 outstanding and the overdue status.
The [D10 API](https://github.com/PDePanchito/proyecto_integrado_backend/blob/master/docs/receivables-api-contract.md)
owns status, balance, actor and receipt replay. Amounts stay decimal strings in transport.
A payment over the current balance is rejected. An exact payoff is valid.

See [the HTTP adapter](../app/features/receivables/receivables-api.ts) and
[the protected workflow](../app/features/receivables/collections-workspace.tsx).
Use a separate UUID for each new document and payment. An uncertain write keeps the
payload and UUID in memory for an identical retry. If the tab closes, reconcile the
document list and payment history before submitting anything again. After confirmation
the view reads current data because a replayed receipt can predate later payments.

A proxy rejection (for example, HTTP 429 or an HTML 403) does not tell us whether
a previous request reached the server. Keep the original key and payload locked
across those responses. For both operations, simulate losing the first successful
response, then a proxy rejection, then a successful replay. Check all three requests
use the same key and body. Expect one document or one payment, respectively.
A confirmed balance conflict instead refreshes the outstanding amount for correction.

Client and job choices load one page at a time. If a later page of documents or
payments fails, use **Anterior** to return to the previous page or retry in place.

## Standalone preview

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

## Supplier payables (MVP-D11)

Check that the [payables API](https://github.com/PDePanchito/proyecto_integrado_backend/pull/72)
is available on the target environment before testing. Only Finanzas can open
**Pagos a proveedores** at `/panel/payables`. Keep this workflow separate from
customer collections and job income.

1. In a fresh test environment, identify an active supplier with an existing
   D4 purchase receipt, for example PRV-02 and FAC-DEMO-2001 from V1.
   At least one receipt for that invoice must still be valid. A purchase order
   number alone is insufficient. Multiple receipts for one supplier invoice
   correspond to one payable.
2. Choose **Nueva factura**, select the supplier and enter the invoice number,
   amount (CLP 80,000) and due date. Register once and reload the list.
3. Use **Registrar pago** to enter CLP 20,000 with a date and test reference.
   Reload and verify CLP 60,000 remaining, one payment and the correct actor.
   If interrupted, retry the original submission from the same form. After a
   reload, check the history before attempting another payment.
4. Verify that a missing invoice, a negative amount and a payment above the
   balance leave the history unchanged. Check direct access as Bodega.

### Implementation notes

Keep the amount and outstanding balance separate, including for documents with no
payments. Pass a canonical two-decimal balance to `PaymentEntry`. Keep the component
mounted for one document and use `onLockedChange` to prevent abandoning an uncertain
operation. Map `PaymentSubmission` through an adapter. Confirm only after a matching
receipt. An uncertain result must retain the original fields and key. After confirmation
refresh the current balance, status and dated payment history with actor and reference.
