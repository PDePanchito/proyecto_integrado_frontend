import { z } from "zod";
import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import { decodePageProjection, isStoredText, isUtcTimestamp } from "../../lib/http/response-data";
import { translateSessionError } from "../auth/session-errors";
import { isBusinessDate, isInt32, isRecord, maxInt32 } from "../jobs/job-validation";
import { lineAmount, scaled, toDecimal } from "./purchase-order-decimal";

export const orderNumberPattern = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;
export const purchaseOrderPageSize = 20;
export const notesLimit = 500;
export const maxLines = 100;
const searchLimit = 100;

const id = z.int32().positive();
const code = z.string().regex(orderNumberPattern);
const name = z.string().min(1);
const date = z.string().refine(isBusinessDate);
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,14})\.\d{3}$/).refine(value => /[1-9]/.test(value));
const price = z.string().regex(/^(?:0|[1-9]\d{0,15})\.\d{2}$/);
const amount = z.string().regex(/^(?:0|[1-9]\d*)\.\d{5}$/);
const unit = z.enum(["UN", "M"]);

const supplierSchema = z.strictObject({ id, supplierCode: code, legalName: name, isActive: z.boolean() });
const lineSchema = z.strictObject({
  lineNumber: z.int32().min(1).max(maxLines), itemId: id, itemCode: code, itemName: name, unit, quantity,
  unitPrice: price.optional(), lineAmount: amount.optional(),
});
const head = {
  id,
  orderNumber: code,
  supplier: supplierSchema,
  orderDate: date,
  notes: z.string().refine(value => isStoredText(value, notesLimit)).nullable(),
  lineCount: z.int32().min(1).max(maxLines),
  totalAmount: amount.optional(),
  createdBy: z.strictObject({ id, displayName: name }),
  createdAt: z.string().refine(isUtcTimestamp),
};
const summarySchema = z.strictObject(head);
const orderSchema = z.strictObject({ ...head, lines: z.array(lineSchema).min(1).max(maxLines) });
const itemOptionSchema = z.strictObject({ id, itemCode: code, name, unit });

export type PurchaseOrderSummary = z.infer<typeof summarySchema>;
export type PurchaseOrder = z.infer<typeof orderSchema>;
export type PurchaseOrderLine = PurchaseOrder["lines"][number];
export type ItemOption = z.infer<typeof itemOptionSchema>;
export type PurchaseOrderPayload = {
  orderNumber: string;
  supplierId: number;
  orderDate: string;
  notes: string | null;
  lines: { itemId: number; quantity: string; unitPrice: string }[];
};
export type RecoveryResult = { kind: "match" | "conflict"; order: PurchaseOrder } | { kind: "missing" };

export const purchaseOrderMessages = {
  orderNumberRequired: "Ingresa el número de la orden.",
  orderNumberFormat: "Usa letras, números, guion o guion bajo, sin espacios (por ejemplo OC-DEMO-0001).",
  duplicate: "Este número de orden ya existe. Revisa la orden existente antes de crear otra.",
  supplier: "Selecciona un proveedor activo.",
  orderDate: "Ingresa una fecha válida (día, mes y año).",
  notes: `Revisa las notas: hasta ${notesLimit} caracteres, en una sola línea.`,
  lines: "Agrega al menos un artículo.",
  tooManyLines: `Puedes agregar hasta ${maxLines} artículos por orden.`,
  quantity: "Ingresa una cantidad mayor que cero, con hasta tres decimales y sin separador de miles.",
  wholeQuantity: "Para artículos en unidades (UN) ingresa un número entero, sin puntos ni comas.",
  unitPrice: "Ingresa un precio igual o mayor que cero, con hasta dos decimales.",
} as const;

const fieldMessages: Record<string, Record<string, string> & { default: string }> = {
  orderNumber: {
    REQUIRED: purchaseOrderMessages.orderNumberRequired, DUPLICATE: purchaseOrderMessages.duplicate,
    OUT_OF_RANGE: "Usa hasta 40 caracteres.", default: purchaseOrderMessages.orderNumberFormat,
  },
  supplierId: { OUT_OF_RANGE: "El proveedor está inactivo. Selecciona un proveedor activo.", default: purchaseOrderMessages.supplier },
  orderDate: { default: purchaseOrderMessages.orderDate },
  notes: { default: purchaseOrderMessages.notes },
  lines: { OUT_OF_RANGE: purchaseOrderMessages.tooManyLines, default: purchaseOrderMessages.lines },
  itemId: {
    DUPLICATE: "Este artículo ya está en otra línea. Ajusta la cantidad de esa línea.",
    OUT_OF_RANGE: "El artículo está inactivo. Quita la línea o selecciona otro artículo.",
    default: "Revisa el artículo de esta línea.",
  },
  quantity: { default: purchaseOrderMessages.quantity },
  unitPrice: { default: purchaseOrderMessages.unitPrice },
};

const createAction = "registrar la orden de compra";

export class PurchaseOrderValidationError extends AppError {
  constructor(readonly fields: Record<string, string>, readonly duplicate: boolean, message: string) {
    super("VALIDATION_FAILED", createAction, message, 400);
  }
}

function fieldMessage(field: string, reason: string): string | undefined {
  const line = /^lines\.\d+\.(itemId|quantity|unitPrice)$/.exec(field);
  const messages = fieldMessages[line ? line[1] : field];
  return messages && (Object.hasOwn(messages, reason) ? messages[reason] : messages.default);
}

function translator(notFound: string) {
  return (body: unknown, status: number) => {
    const session = translateSessionError(body, status);
    if (session) return session;
    if (!isRecord(body) || typeof body.code !== "string") return;
    if (status === 400 && body.code === "VALIDATION_FAILED") {
      const fields: Record<string, string> = {};
      let duplicate = false;
      let unexpected = false;
      for (const detail of Array.isArray(body.details) ? body.details : []) {
        if (!isRecord(detail) || typeof detail.field !== "string" || typeof detail.code !== "string") continue;
        if (detail.field === "orderNumber" && detail.code === "DUPLICATE") duplicate = true;
        if (detail.code === "UNEXPECTED_PARAMETER") unexpected = true;
        const message = fieldMessage(detail.field, detail.code);
        if (message && !Object.hasOwn(fields, detail.field)) fields[detail.field] = message;
      }
      return new PurchaseOrderValidationError(fields, duplicate, duplicate ? purchaseOrderMessages.duplicate
        : unexpected ? "La solicitud contiene datos no permitidos. Actualiza la página e inténtalo de nuevo."
          : "Revisa los campos señalados de la orden y vuelve a intentarlo.");
    }
    if (status === 404 && body.code === "NOT_FOUND") return new AppError("NOT_FOUND", createAction, notFound, status);
  };
}

const listNotFound = "Las órdenes de compra no están disponibles en esta dirección. Actualiza la página e inténtalo de nuevo.";
const detailNotFound = "La orden de compra no está disponible. Vuelve a la lista y selecciona otra.";
const createNotFound = "El proveedor o un artículo ya no existe. Actualiza la página y vuelve a seleccionarlo.";

export function explainPurchaseOrderError(error: unknown): string {
  if (error instanceof AppError) {
    if (error.status === 401) return "Tu sesión terminó. Inicia sesión de nuevo para continuar.";
    if (error.code === "NETWORK") {
      return navigator.onLine === false
        ? "Tu dispositivo está sin conexión. Conéctate a internet e inténtalo de nuevo."
        : "No pudimos conectar con Omega. Revisa tu conexión e inténtalo de nuevo.";
    }
    if (error.code === "TIMEOUT") return "Omega tardó demasiado en responder. Inténtalo de nuevo.";
    if (error.code === "INVALID_RESPONSE") return "Omega envió una respuesta inesperada. Actualiza los datos antes de volver a intentarlo.";
    return error.message;
  }
  return "Ocurrió un problema con las órdenes de compra. Actualiza los datos y vuelve a intentarlo.";
}

// A rejection is final only when the server provably handled this request. On a retry after an
// uncertain send, an answer from the Worker or the session check says nothing about the first send.
export function isUncertainPurchaseOrderWrite(error: unknown, replaying: boolean): boolean {
  if (!(error instanceof AppError)) return true;
  if (error.code === "INVALID_INPUT" || error instanceof PurchaseOrderValidationError) return false;
  if ((error.status === 404 && error.code === "NOT_FOUND") || error.status === 401 ||
      (error.status === 403 && (error.code === "FORBIDDEN" || error.code === "REQUEST_ORIGIN_REJECTED"))) return replaying;
  return true;
}

function invalidInput(message: string): never {
  throw new AppError("INVALID_INPUT", createAction, message);
}

function checkPrices(order: PurchaseOrderSummary, prices: boolean) {
  if ((order.totalAmount !== undefined) !== prices) throw new Error("Unexpected price visibility");
}

function checkOrder(order: PurchaseOrder, prices: boolean) {
  checkPrices(order, prices);
  if (order.lineCount !== order.lines.length) throw new Error("Unexpected line count");
  const items = new Set<number>();
  let total = 0n;
  order.lines.forEach((line, index) => {
    if (line.lineNumber !== index + 1 || items.has(line.itemId)) throw new Error("Unexpected line order");
    items.add(line.itemId);
    if ((line.unitPrice !== undefined) !== prices || (line.lineAmount !== undefined) !== prices) {
      throw new Error("Unexpected price visibility");
    }
    if (line.unitPrice === undefined) return;
    const product = lineAmount(line.quantity, line.unitPrice);
    if (toDecimal(product, 5) !== line.lineAmount) throw new Error("Unexpected line amount");
    total += product;
  });
  if (prices && toDecimal(total, 5) !== order.totalAmount) throw new Error("Unexpected total");
  return order;
}

export function decodePurchaseOrder(body: unknown, prices: boolean) {
  return checkOrder(orderSchema.parse(body), prices);
}

// Compares only what the user submitted, at the stored scales, so 24 and 24.000 are the same quantity.
export function matchesSubmission(order: PurchaseOrder, payload: PurchaseOrderPayload) {
  return order.orderNumber === payload.orderNumber && order.supplier.id === payload.supplierId &&
    order.orderDate === payload.orderDate && order.notes === payload.notes && order.lines.length === payload.lines.length &&
    order.lines.every((line, index) => {
      const sent = payload.lines[index];
      return line.itemId === sent.itemId && line.unitPrice !== undefined &&
        scaled(line.quantity, 3) === scaled(sent.quantity, 3) && scaled(line.unitPrice, 2) === scaled(sent.unitPrice, 2);
    });
}

function checkPayload(payload: PurchaseOrderPayload) {
  const { orderNumber, supplierId, orderDate, notes, lines } = payload;
  const ids = new Set(lines.map(line => line.itemId));
  if (!orderNumberPattern.test(orderNumber) || !isInt32(supplierId) || !isBusinessDate(orderDate) ||
      (notes !== null && (!isStoredText(notes, notesLimit) || notes.length > notesLimit)) ||
      lines.length < 1 || lines.length > maxLines || ids.size !== lines.length ||
      !lines.every(line => isInt32(line.itemId) && quantity.safeParse(line.quantity).success && price.safeParse(line.unitPrice).success)) {
    invalidInput("Revisa el número, el proveedor, la fecha, las notas y los artículos antes de registrar la orden.");
  }
}

async function request<T>(path: string, action: string, notFound: string, decode: (body: unknown) => T, options: {
  signal?: AbortSignal; body?: object;
} = {}): Promise<T> {
  const { signal, body } = options;
  signal?.throwIfAborted();
  const client = createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href, translateError: translator(notFound) });
  try {
    const result = await client(path, {
      action,
      method: body ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal,
      ...(body && { headers: { "Content-Type": "application/json", "X-Omega-Request": "1" }, body: JSON.stringify(body) }),
      decode: (value, status) => {
        if (status !== (body ? 201 : 200)) throw new Error("Unexpected purchase order status");
        return decode(value);
      },
    }, { preserveClientErrors: true });
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    if ((!signal?.aborted || isTimeoutError(signal.reason)) && error instanceof AppError && error.status === 401) {
      window.dispatchEvent(new Event("omega:session-required"));
    }
    throw error;
  }
}

function pageQuery(offset: number, q?: string) {
  if (!isInt32(offset, 0)) throw new AppError("INVALID_INPUT", "cargar las órdenes de compra", "La página solicitada no es válida.");
  const query = new URLSearchParams({ limit: String(purchaseOrderPageSize), offset: String(offset) });
  const search = q?.trim().slice(0, searchLimit);
  if (search) query.set("q", search);
  return query;
}

export async function listPurchaseOrders({ q, offset = 0, prices, signal }: {
  q?: string; offset?: number; prices: boolean; signal?: AbortSignal;
}) {
  return request(`purchase-orders?${pageQuery(offset, q)}`, "cargar las órdenes de compra", listNotFound, body =>
    decodePageProjection(body, { limit: purchaseOrderPageSize, offset }, maxInt32, item => {
      const order = summarySchema.parse(item);
      checkPrices(order, prices);
      return order;
    }), { signal });
}

export async function getPurchaseOrder(orderId: number, prices: boolean, signal?: AbortSignal) {
  if (!isInt32(orderId)) throw new AppError("INVALID_INPUT", "cargar la orden de compra", detailNotFound);
  return request(`purchase-orders/${orderId}`, "cargar la orden de compra", detailNotFound, body => {
    const order = decodePurchaseOrder(body, prices);
    if (order.id !== orderId) throw new Error("Unexpected purchase order");
    return order;
  }, { signal });
}

// Recovery sends only orderNumber, so the server applies its default page (limit 20, offset 0).
export async function findPurchaseOrderByNumber(orderNumber: string, signal?: AbortSignal) {
  if (!orderNumberPattern.test(orderNumber)) invalidInput(purchaseOrderMessages.orderNumberFormat);
  const query = new URLSearchParams({ orderNumber });
  const page = await request(`purchase-orders?${query}`, "verificar la orden de compra", listNotFound, body =>
    decodePageProjection(body, { limit: purchaseOrderPageSize, offset: 0 }, 1, item => {
      const order = summarySchema.parse(item);
      checkPrices(order, true);
      if (order.orderNumber !== orderNumber) throw new Error("Unexpected order number");
      return order;
    }), { signal });
  return page.items[0];
}

export async function recoverPurchaseOrder(payload: PurchaseOrderPayload, signal?: AbortSignal): Promise<RecoveryResult> {
  const found = await findPurchaseOrderByNumber(payload.orderNumber, signal);
  if (!found) return { kind: "missing" };
  const order = await getPurchaseOrder(found.id, true, signal);
  return { kind: matchesSubmission(order, payload) ? "match" : "conflict", order };
}

export async function createPurchaseOrder(payload: PurchaseOrderPayload, signal?: AbortSignal) {
  checkPayload(payload);
  return request("purchase-orders", createAction, createNotFound, body => {
    const order = decodePurchaseOrder(body, true);
    if (!matchesSubmission(order, payload)) throw new Error("Unexpected purchase order receipt");
    return order;
  }, { body: payload, signal });
}

export async function listItemOptions({ q, offset = 0, signal }: { q?: string; offset?: number; signal?: AbortSignal }) {
  return request(`purchase-orders/item-options?${pageQuery(offset, q)}`, "cargar los artículos", listNotFound, body =>
    decodePageProjection(body, { limit: purchaseOrderPageSize, offset }, maxInt32, item => itemOptionSchema.parse(item)),
  { signal });
}
