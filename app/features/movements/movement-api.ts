import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";
import { captureFields, decodePageProjection, isUtcTimestamp } from "../../lib/http/response-data";
import { translateSessionError } from "../auth/session-errors";
import { maxInteger, type ItemUnit } from "../items/item";
import { listWarehouses } from "../items/item-api";

type Option = { id: number; label: string };
const isId = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 && value <= maxInteger;

type Line = { itemId: number; quantity: string };
export type MovementInput = { warehouseId: number; occurredAt: string } & (
  { type: "ingreso_compra"; supplierId: number; documentNumber: string; purchaseOrderReference?: string; lines: (Line & { unitCost: string })[] } |
  { type: "egreso_obra" | "devolucion_obra"; jobId: number; lines: Line[] } |
  { type: "merma"; reason: string; lines: Line[] }
);
export type MovementKind = MovementInput["type"];
export type MovementReceipt = {
  id: number; folio: string; occurredAt: string;
  lines: (Line & { unit: ItemUnit })[];
};

export class MovementFailure extends AppError {
  constructor(code: string, status: number, message: string, readonly fields: Record<string, string> = {}) {
    super(code, "registrar el movimiento", message, status);
  }
}

const failures: Record<string, [number, string]> = {
  BAD_REQUEST: [400, "Revisa el formato de la solicitud y vuelve a enviarla."],
  NOT_FOUND: [404, "El registro ya no está disponible. Actualiza las opciones y revisa tu selección."],
  INSUFFICIENT_STOCK: [409, "No hay stock suficiente en esta bodega. Revisa las existencias y ajusta la cantidad."],
  EXCESS_RETURN: [409, "La devolución supera lo entregado a esta obra. Revisa la obra y la cantidad."],
  JOB_CLOSED: [409, "La obra está cerrada y no admite nuevas salidas ni devoluciones. Selecciona una obra en curso."],
  IDEMPOTENCY_KEY_REUSED: [409, "La clave de envío ya corresponde a otra operación. Verifica el registro antes de volver a enviarlo."],
  PAYLOAD_TOO_LARGE: [413, "La solicitud es demasiado grande. Reduce la cantidad de datos y vuelve a enviarla."],
  UNSUPPORTED_MEDIA_TYPE: [415, "El servidor no pudo leer el formato del movimiento. Actualiza la página y vuelve a intentarlo."],
};

function validationMessage(field: string, code: unknown) {
  if (field === "reason")
    return code === "REQUIRED" ? "Ingresa el motivo de la merma." : "Revisa el motivo. Usa hasta 1000 caracteres sin caracteres de control.";
  if (code === "REQUIRED") return "Completa este campo.";
  if (code === "DUPLICATE") return "Este artículo ya está en el movimiento.";
  if (field.endsWith(".itemId") && code === "OUT_OF_RANGE")
    return "Revisa que el artículo esté activo. Las salidas, devoluciones y mermas también requieren un precio vigente positivo.";
  if (field === "occurredAt") return "Ingresa una fecha y hora válidas que no estén en el futuro.";
  if (field.endsWith(".quantity")) return "Revisa la cantidad positiva, su unidad y su precisión decimal.";
  if (field.endsWith(".unitCost")) return "Ingresa un costo neto positivo con hasta dos decimales.";
  return "Revisa el valor de este campo.";
}

function translate(body: unknown, status: number) {
  const session = translateSessionError(body, status);
  if (session) return session;
  if (!body || typeof body !== "object" || !("code" in body) || typeof body.code !== "string") return;
  const { code } = body;
  if (status === 400 && code === "VALIDATION_FAILED") {
    const fields: Record<string, string> = {};
    if ("details" in body && Array.isArray(body.details)) {
      for (const detail of body.details) {
        const field = detail?.field;
        if (typeof field === "string" && /^(warehouseId|supplierId|jobId|documentNumber|purchaseOrderReference|occurredAt|reason|lines(\.\d{1,2}\.(itemId|quantity|unitCost))?)$/.test(field))
          fields[field] = validationMessage(field, detail.code);
      }
    }
    return new MovementFailure(code, status, "Revisa los campos indicados antes de guardar.", fields);
  }
  const known = Object.hasOwn(failures, code) ? failures[code] : undefined;
  if (known?.[0] === status) return new MovementFailure(code, status, known[1]);
}

function client() {
  return createHttpClient({ baseUrl: new URL("/api/inventory/", window.location.origin).href, translateError: translate });
}
const transport = { credentials: "same-origin", cache: "no-store" } as const;

async function authenticated<T>(operation: Promise<T>, signal: AbortSignal) {
  try {
    const result = await operation;
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
    throw error;
  }
}

function itemOption(value: unknown) {
  const { id, itemCode, name, unit, isActive } = captureFields(value, ["id", "itemCode", "name", "unit", "isActive"]);
  if (!isId(id) || typeof itemCode !== "string" || typeof name !== "string" ||
      (unit !== "UN" && unit !== "M") || typeof isActive !== "boolean") throw new Error("Invalid item lookup");
  return { id, label: `${itemCode} · ${name}`, unit: unit as ItemUnit, available: isActive };
}

function supplierOption(value: unknown) {
  const { id, supplierCode, legalName, isActive } = captureFields(value, ["id", "supplierCode", "legalName", "isActive"]);
  if (!isId(id) || typeof supplierCode !== "string" || typeof legalName !== "string" || typeof isActive !== "boolean")
    throw new Error("Invalid supplier lookup");
  return { id, label: `${supplierCode} · ${legalName}`, available: isActive };
}

function jobOption(value: unknown) {
  const { id, jobCode, name, status } = captureFields(value, ["id", "jobCode", "name", "status"]);
  if (!isId(id) || typeof jobCode !== "string" || typeof name !== "string" || (status !== "en_proceso" && status !== "finalizada"))
    throw new Error("Invalid job lookup");
  return { id, label: `${jobCode} · ${name}`, available: status === "en_proceso" };
}

async function listOptions<T extends Option & { available: boolean }>(
  kind: "items" | "suppliers" | "jobs", decode: (value: unknown) => T, signal: AbortSignal,
) {
  const limit = 100;
  const options = new Map<number, T>();
  const request = client();
  for (let offset = 0; offset <= maxInteger; offset += limit) {
    const page = await authenticated(request(`lookups?kind=${kind}&limit=${limit}&offset=${offset}`, {
      ...transport, signal, action: "cargar las opciones del movimiento", decode: (body, status) => {
        if (status !== 200) throw new Error("Invalid lookup status");
        return decodePageProjection(body, { limit, offset }, maxInteger, decode);
      },
    }, { preserveClientErrors: true }), signal);
    for (const option of page.items) if (option.available) options.set(option.id, option);
    if (offset + limit >= page.total) break;
  }
  return options;
}

export async function loadMovementOptions(signal: AbortSignal) {
  const [warehouses, items, suppliers, jobs] = await Promise.all([
    listWarehouses(signal), listOptions("items", itemOption, signal), listOptions("suppliers", supplierOption, signal),
    listOptions("jobs", jobOption, signal),
  ]);
  return { warehouses: new Map(warehouses.map(({ id, name }) => [id, { id, label: name }])), items, suppliers, jobs };
}

function receipt(body: unknown, status: number, input: MovementInput, actorId: number): MovementReceipt {
  const value = captureFields(
    body, ["id", "folio", "type", "warehouseId", "supplierId", "documentNumber", "purchaseOrderReference", "jobId",
      "reason", "author", "occurredAt", "createdAt", "reversesId", "countId", "lines"],
  );
  const purchase = input.type === "ingreso_compra";
  const returning = input.type === "devolucion_obra";
  const outgoing = input.type === "egreso_obra";
  const author = captureFields(value.author, ["id", "displayName"]);
  if (status !== 201 || !isId(value.id) || value.folio !== `MOV-${value.id}` ||
      value.type !== input.type || value.warehouseId !== input.warehouseId || author.id !== actorId ||
      value.supplierId !== (purchase ? input.supplierId : null) || value.jobId !== ("jobId" in input ? input.jobId : null) ||
      value.reason !== (input.type === "merma" ? input.reason : null) ||
      value.documentNumber !== (purchase ? input.documentNumber : null) ||
      value.purchaseOrderReference !== ((purchase && input.purchaseOrderReference) || null) ||
      !isUtcTimestamp(value.occurredAt) || Date.parse(value.occurredAt) !== Date.parse(input.occurredAt) ||
      !Array.isArray(value.lines) || value.lines.length !== input.lines.length)
    throw new Error("Invalid movement receipt");
  const lines = value.lines.map((line, index) => {
    const fields = captureFields(line, ["id", "lineNumber", "itemId", "unit", "quantity", "stockDelta", "deliveredDelta", "reversesLineId"]);
    const sent = input.lines[index];
    const [whole, decimals = ""] = sent.quantity.split(".");
    const quantity = `${whole.replace(/^0+(?=\d)/, "")}.${decimals.padEnd(3, "0")}`;
    const expectedStock = purchase || returning ? quantity : `-${quantity}`;
    const expectedDelivered = outgoing ? quantity : returning ? `-${quantity}` : "0.000";
    if (fields.lineNumber !== index + 1 || fields.itemId !== sent.itemId || fields.quantity !== quantity ||
        (fields.unit !== "UN" && fields.unit !== "M") || fields.stockDelta !== expectedStock ||
        fields.deliveredDelta !== expectedDelivered) throw new Error("Invalid movement receipt line");
    return { itemId: sent.itemId, quantity, unit: fields.unit as ItemUnit };
  });
  return { id: value.id, folio: value.folio, occurredAt: value.occurredAt, lines };
}

export function prepareMovement(input: MovementInput, actorId: number) {
  const key = crypto.randomUUID();
  const body = JSON.stringify(input);
  return (signal: AbortSignal) => authenticated(client()("movements", {
    ...transport, signal, method: "POST", action: "registrar el movimiento", body,
    headers: { "Content-Type": "application/json", "X-Omega-Request": "1", "Idempotency-Key": key },
    decode: (body, status) => receipt(body, status, input, actorId),
  }, { preserveClientErrors: true, validateResponse: (value, response) => {
    if (response.headers.get("Location") !== `/api/inventory/movements/${value.id}`) throw new Error("Invalid movement Location");
  } }), signal);
}
