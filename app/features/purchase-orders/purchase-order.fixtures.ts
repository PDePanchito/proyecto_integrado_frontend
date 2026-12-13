import type { PurchaseOrder, PurchaseOrderPayload } from "./purchase-orders-api";

// Synthetic demo data; not a real supplier, order or price list.
export const orderSupplier = { id: 21, supplierCode: "PRV-01", legalName: "Refrigeración Sur Demo SpA", isActive: true };
export const copperPipe = { id: 5, itemCode: "CU-14", name: "Cañería de cobre 1/4", unit: "M" as const };
export const serviceValve = { id: 6, itemCode: "VAL-01", name: "Válvula de servicio", unit: "UN" as const };

export const purchaseOrderFixture: PurchaseOrder = {
  id: 7, orderNumber: "OC-DEMO-0001", supplier: orderSupplier, orderDate: "2026-12-12", notes: "Entrega en bodega central",
  lineCount: 2, totalAmount: "38881.25000", createdBy: { id: 8, displayName: "Finanzas Demo" }, createdAt: "2026-12-12T15:00:00.000Z",
  lines: [
    { lineNumber: 1, itemId: 5, itemCode: "CU-14", itemName: copperPipe.name, unit: "M", quantity: "12.500", unitPrice: "1990.50", lineAmount: "24881.25000" },
    { lineNumber: 2, itemId: 6, itemCode: "VAL-01", itemName: serviceValve.name, unit: "UN", quantity: "4.000", unitPrice: "3500.00", lineAmount: "14000.00000" },
  ],
};

export const purchaseOrderPayload: PurchaseOrderPayload = {
  orderNumber: "OC-DEMO-0001", supplierId: 21, orderDate: "2026-12-12", notes: "Entrega en bodega central",
  lines: [{ itemId: 5, quantity: "12.500", unitPrice: "1990.50" }, { itemId: 6, quantity: "4.000", unitPrice: "3500.00" }],
};

const omit = <T extends object>(value: T, keys: string[]) =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key))) as T;

// The API removes price keys for Bodega instead of leaving them empty.
export function withoutPrices(order: PurchaseOrder): PurchaseOrder {
  return { ...omit(order, ["totalAmount"]), lines: order.lines.map(line => omit(line, ["unitPrice", "lineAmount"])) };
}

export const summaryOf = (order: PurchaseOrder) => omit(order, ["lines"]);
