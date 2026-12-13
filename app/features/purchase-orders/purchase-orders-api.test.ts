import { afterEach, expect, it, vi } from "vitest";
import { AppError } from "../../lib/http/errors";
import { purchaseOrderFixture as order, purchaseOrderPayload as payload, summaryOf, withoutPrices } from "./purchase-order.fixtures";
import {
  createPurchaseOrder, decodePurchaseOrder, isUncertainPurchaseOrderWrite, listPurchaseOrders, matchesSubmission,
  PurchaseOrderValidationError, recoverPurchaseOrder,
} from "./purchase-orders-api";

const page = <T,>(items: T[], url: URL) => Response.json({
  items, total: items.length, limit: Number(url.searchParams.get("limit") ?? 20), offset: Number(url.searchParams.get("offset") ?? 0),
});

function stub(handler: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => handler(new URL(String(input)), init));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => vi.unstubAllGlobals());

it("accepts an order only when line numbers, line amounts and the total add up", () => {
  expect(decodePurchaseOrder(order, true)).toEqual(order);
  expect(decodePurchaseOrder(withoutPrices(order), false)).toEqual(withoutPrices(order));
  expect(() => decodePurchaseOrder({ ...order, totalAmount: "38881.26000" }, true)).toThrow();
  expect(() => decodePurchaseOrder({ ...order, lines: [{ ...order.lines[0], lineAmount: "24881.00000" }, order.lines[1]] }, true)).toThrow();
  expect(() => decodePurchaseOrder({ ...order, lines: [order.lines[1], order.lines[0]] }, true)).toThrow();
  expect(() => decodePurchaseOrder({ ...order, lineCount: 3 }, true)).toThrow();
  expect(() => decodePurchaseOrder({ ...order, internalCost: "1.00" }, true)).toThrow();
});

it("rejects price keys sent to Bodega and missing prices for Finanzas", () => {
  expect(() => decodePurchaseOrder(order, false)).toThrow();
  expect(() => decodePurchaseOrder(withoutPrices(order), true)).toThrow();
});

it("compares a stored order with the submission at the stored scales", () => {
  expect(matchesSubmission(order, { ...payload, lines: [{ itemId: 5, quantity: "12.5", unitPrice: "1990.5" }, { itemId: 6, quantity: "4", unitPrice: "3500" }] })).toBe(true);
  expect(matchesSubmission(order, { ...payload, notes: null })).toBe(false);
  expect(matchesSubmission(order, { ...payload, lines: [...payload.lines].reverse() })).toBe(false);
  expect(matchesSubmission(withoutPrices(order), payload)).toBe(false);
});

it("posts the payload with the Omega request header and no idempotency key", async () => {
  const fetcher = stub(() => Response.json(order, { status: 201 }));
  await expect(createPurchaseOrder(payload)).resolves.toEqual(order);
  const [url, init] = fetcher.mock.calls[0];
  expect(new URL(String(url)).pathname).toBe("/api/purchase-orders");
  expect(init?.method).toBe("POST");
  expect(JSON.parse(String(init?.body))).toEqual(payload);
  const headers = new Headers(init?.headers);
  expect(headers.get("X-Omega-Request")).toBe("1");
  expect(headers.get("Idempotency-Key")).toBeNull();
});

it("rejects a receipt that does not match what was sent", async () => {
  stub(() => Response.json({ ...order, notes: null }, { status: 201 }));
  await expect(createPurchaseOrder(payload)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("refuses an invalid payload before sending anything", async () => {
  const fetcher = stub(() => Response.json(order, { status: 201 }));
  for (const invalid of [
    { ...payload, orderNumber: "oc 1" },
    { ...payload, notes: "a".repeat(501) },
    { ...payload, lines: [] },
    { ...payload, lines: [payload.lines[0], payload.lines[0]] },
    { ...payload, lines: [{ itemId: 5, quantity: "0.000", unitPrice: "1.00" }] },
  ]) await expect(createPurchaseOrder(invalid)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});

it("maps server details to fields and flags a duplicate number", async () => {
  stub(() => Response.json({ code: "VALIDATION_FAILED", details: [
    { field: "orderNumber", code: "DUPLICATE" }, { field: "lines.1.itemId", code: "OUT_OF_RANGE" },
    { field: "lines.0.quantity", code: "INVALID_FORMAT" }, { field: "supplierId", code: "OUT_OF_RANGE" },
  ] }, { status: 400 }));
  const error = await createPurchaseOrder(payload).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(PurchaseOrderValidationError);
  expect(error).toMatchObject({ duplicate: true, fields: {
    orderNumber: "Este número de orden ya existe. Revisa la orden existente antes de crear otra.",
    "lines.1.itemId": "El artículo está inactivo. Quita la línea o selecciona otro artículo.",
    "lines.0.quantity": "Ingresa una cantidad mayor que cero, con hasta tres decimales y sin separador de miles.",
    supplierId: "El proveedor está inactivo. Selecciona un proveedor activo.",
  } });
});

it("treats only proven rejections of a first send as final", () => {
  const validation = new PurchaseOrderValidationError({}, false, "x");
  const forbidden = new AppError("FORBIDDEN", "x", "x", 403);
  const missing = new AppError("NOT_FOUND", "x", "x", 404);
  expect(isUncertainPurchaseOrderWrite(validation, false)).toBe(false);
  expect(isUncertainPurchaseOrderWrite(validation, true)).toBe(false);
  expect(isUncertainPurchaseOrderWrite(forbidden, false)).toBe(false);
  expect(isUncertainPurchaseOrderWrite(forbidden, true)).toBe(true);
  expect(isUncertainPurchaseOrderWrite(missing, true)).toBe(true);
  expect(isUncertainPurchaseOrderWrite(new AppError("NETWORK", "x", "x"), false)).toBe(true);
  expect(isUncertainPurchaseOrderWrite(new AppError("HTTP_ERROR", "x", "x", 502), false)).toBe(true);
  expect(isUncertainPurchaseOrderWrite(new TypeError("lost"), false)).toBe(true);
});

it.each([
  { label: "the same order", stored: order, kind: "match" },
  { label: "another order under the number", stored: { ...order, supplier: { ...order.supplier, id: 22 } }, kind: "conflict" },
])("recovers $label by its unique number", async ({ stored, kind }) => {
  const fetcher = stub(url => url.pathname === "/api/purchase-orders" ? page([summaryOf(stored)], url) : Response.json(stored));
  await expect(recoverPurchaseOrder(payload)).resolves.toEqual({ kind, order: stored });
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname + new URL(String(url)).search))
    .toEqual(["/api/purchase-orders?orderNumber=OC-DEMO-0001", "/api/purchase-orders/7"]);
});

it("reports a missing order and rejects a lookup that returns another number", async () => {
  stub(url => page([], url));
  await expect(recoverPurchaseOrder(payload)).resolves.toEqual({ kind: "missing" });
  stub(url => page([summaryOf({ ...order, orderNumber: "OC-DEMO-0002" })], url));
  await expect(recoverPurchaseOrder(payload)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("rejects a list with totals when the reader is Bodega", async () => {
  stub(url => page([summaryOf(order)], url));
  await expect(listPurchaseOrders({ prices: false })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  stub(url => page([summaryOf(withoutPrices(order))], url));
  await expect(listPurchaseOrders({ prices: false, q: "  PRV  " })).resolves.toMatchObject({ total: 1 });
});

it("announces an expired session so the app can ask for login again", async () => {
  stub(() => Response.json({ code: "SESSION_EXPIRED" }, { status: 401 }));
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  await expect(listPurchaseOrders({ prices: true })).rejects.toMatchObject({ status: 401 });
  window.removeEventListener("omega:session-required", listener);
  expect(listener).toHaveBeenCalledOnce();
});
