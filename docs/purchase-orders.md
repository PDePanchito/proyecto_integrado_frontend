# Purchase orders (MVP-D9)

## Who sees what

Open **Órdenes de compra** at `/panel/purchases`. Finance also reaches it from **Oficina**.

| Role | Access |
| --- | --- |
| `finance` | Lists, searches and opens orders with net prices and totals. Registers new orders. |
| `management` | Reads orders with net prices and totals. Cannot register. |
| `warehouse` | Reads orders without prices or amounts. The API removes those keys for Bodega, and the screen rejects a response that still has them. Bodega uses the order number as the reference of the purchase receipt in **Movimientos**. |

Other roles get **Acceso restringido** before any request is sent. Registering an order does not change stock.

The API is in backend pull requests [#51](https://github.com/PDePanchito/proyecto_integrado_backend/pull/51)
(contract) and [#70](https://github.com/PDePanchito/proyecto_integrado_backend/pull/70) (endpoints and CP-21).
See [the HTTP adapter](../app/features/purchase-orders/purchase-orders-api.ts) and
[the protected workflow](../app/features/purchase-orders/purchase-orders-workspace.tsx).

## Registering an order (Finance)

1. Choose **Nueva orden de compra**. Enter a unique number such as `OC-2026-0001`
   (letters, digits, `-` or `_`, up to 40 characters; the screen converts it to upper case),
   the order date, an active supplier and optional notes (one line, up to 500 characters).
2. Add each item with its quantity and net unit price in CLP, without VAT.
   - Items measured in units (`UN`) take whole numbers only, with no dot or comma.
     In Chile `1.000` reads as one thousand, so the screen refuses to guess.
   - Items measured in metres (`M`) take up to three decimals; use a comma, for example `12,5`.
   - Prices take up to two decimals and no thousands separator. Zero is allowed.
   - An item can appear once per order, and an order holds up to 100 items.
3. Choose **Revisar orden**. The review shows a preview of the net total computed in the
   browser with exact decimals. Choose **Confirmar y registrar** to send it.
4. The saved order opens with the totals computed by the API. The screen checks that every
   line amount and the total match the quantities and prices before showing them.

Amounts travel as decimal strings (`12.500`, `1990.50`, `24881.25000`) and are never
converted to floating point.

## Uncertain sends

The API has no idempotency key for orders; the unique order number plays that role.
When the response is lost (network error, timeout, proxy error), the screen looks the
number up and compares the stored order with what was sent:

- **Same content**: the order is shown as confirmed. Nothing is sent again.
- **Different content under that number**: nothing was registered for this draft. The
  existing order is shown and the draft is kept so the number can be changed.
- **Not found**: the screen offers **Verificar de nuevo** and **Reenviar la misma orden**.
  If the resend reports the number as taken, the screen looks it up again before
  deciding, because the first send may have been stored late.
- **Lookup failed**: the screen offers only **Verificar de nuevo**.

While the result is unknown, the fields stay locked and leaving the section asks for
confirmation. A validation error on a first send (for example a duplicate number or an
inactive item) returns to the draft with the message next to the field or line.

## Audit history

Registered orders appear in **Auditoría** under the module **Órdenes de compra** as
**Orden de compra registrada**, with the supplier and the number of items. Prices are not
part of the audit event.

## Rehearsal

Use synthetic suppliers and items only. As Finance, register an order with one `M` line
(`12,5` × `1990,50`) and one `UN` line (`4` × `3500`); expect a net total of `$38.881,25`.
Open it as Gerencia (same total) and as Bodega (no prices). To check recovery, stop the
backend right after **Confirmar y registrar**, start it again and choose **Verificar de nuevo**.
