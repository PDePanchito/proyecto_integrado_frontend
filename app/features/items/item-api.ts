import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import { captureFields, decodePageProjection, isStoredText } from "../../lib/http/response-data";
import { translateSessionError } from "../auth/session-errors";
import {
  maxInteger,
  pageSize,
  type Item,
  type ItemCreateInput,
  type ItemPage,
  type ItemUpdateInput,
  type WarehouseBalance,
  type WarehouseLookup,
} from "./item";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isPositiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= maxInteger;
const isItemCode = (value: unknown): value is string =>
  isText(value) && /^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(value);
const isDecimalString = (value: unknown, scale: 2 | 3): value is string => {
  if (!isText(value)) return false;
  const maxWhole = 18 - scale;
  return new RegExp(`^(?:0|[1-9]\\d{0,${maxWhole - 1}})\\.\\d{${scale}}$`).test(value);
};

function decodeItem(value: unknown): Item {
  const fields = captureFields(
    value,
    ["id", "itemCode", "name", "unit", "location", "description", "minimumStock", "criticalStock", "isActive", "version"],
    { optional: ["currentListPrice"] },
  );
  if (
    !isPositiveInt(fields.id) ||
    !isItemCode(fields.itemCode) ||
    !isStoredText(fields.name, 200) ||
    (fields.unit !== "UN" && fields.unit !== "M") ||
    !(fields.location === null || isStoredText(fields.location, 80)) ||
    !(fields.description === null || isStoredText(fields.description, 500)) ||
    !isDecimalString(fields.minimumStock, 3) ||
    !isDecimalString(fields.criticalStock, 3) ||
    BigInt(fields.criticalStock.replace(".", "")) > BigInt(fields.minimumStock.replace(".", "")) ||
    !(fields.currentListPrice === undefined || isDecimalString(fields.currentListPrice, 2)) ||
    typeof fields.isActive !== "boolean" ||
    !isPositiveInt(fields.version)
  ) {
    throw new Error("Invalid item response");
  }
  return fields as unknown as Item;
}

function decodeItemPage(value: unknown, offset: number): ItemPage {
  return decodePageProjection(value, { limit: pageSize, offset }, maxInteger, decodeItem);
}

function decodeWarehouse(value: unknown): WarehouseLookup {
  const fields = captureFields(value, ["id", "name"]);
  if (!isPositiveInt(fields.id) || !isStoredText(fields.name, 200)) {
    throw new Error("Invalid warehouse lookup");
  }
  return fields as unknown as WarehouseLookup;
}

function decodeBalance(value: unknown, expectedWarehouseId: number): WarehouseBalance {
  const fields = captureFields(
    value,
    ["itemId", "itemCode", "name", "unit", "warehouseId", "quantity", "version"],
    { optional: ["currentListPrice", "netDelivered"] },
  );
  if (
    !isPositiveInt(fields.itemId) ||
    !isItemCode(fields.itemCode) ||
    !isStoredText(fields.name, 200) ||
    (fields.unit !== "UN" && fields.unit !== "M") ||
    fields.warehouseId !== expectedWarehouseId ||
    !isDecimalString(fields.quantity, 3) ||
    !isText(fields.version) ||
    !/^(?:0|[1-9]\d{0,18})$/.test(fields.version) ||
    !(fields.currentListPrice === undefined || isDecimalString(fields.currentListPrice, 2))
  ) {
    throw new Error("Invalid warehouse balance");
  }
  return fields as unknown as WarehouseBalance;
}

function decodeBalancePage(value: unknown, expectedWarehouseId: number, limit: number, offset: number) {
  const raw = captureFields(value, ["items", "total", "limit", "offset"]);
  if (
    !Array.isArray(raw.items) ||
    typeof raw.total !== "number" ||
    !Number.isInteger(raw.total) ||
    raw.total < 0 ||
    raw.total > maxInteger ||
    raw.limit !== limit ||
    raw.offset !== offset ||
    raw.items.length > limit ||
    raw.items.length > raw.total
  ) {
    throw new Error("Invalid warehouse balance page");
  }
  return {
    items: raw.items.map(item => decodeBalance(item, expectedWarehouseId)),
    total: raw.total,
    limit,
    offset,
  };
}

export class ItemFailure extends AppError {
  constructor(code: string, status: number, message: string, readonly fields: Record<string, string> = {}) {
    super(code, "guardar el artículo", message, status);
  }
}

const allowedDetailFields = /^(itemCode|name|unit|currentListPrice|minimumStock|criticalStock|location|description|isActive|expectedVersion|body|query)$/;

const genericValidationMessages: Record<string, string> = {
  REQUIRED: "Completa este campo.",
  INVALID_TYPE: "Revisa el tipo de dato de este campo.",
  INVALID_FORMAT: "Revisa el formato de este campo.",
  OUT_OF_RANGE: "El valor está fuera del rango permitido.",
  UNEXPECTED_PARAMETER: "Actualiza la página: la solicitud contiene campos no permitidos.",
};

function fieldMessage(field: string, code: string) {
  if (field === "criticalStock" && code === "OUT_OF_RANGE") {
    return "El stock crítico debe ser menor o igual al mínimo.";
  }
  if (field === "unit" && code === "OUT_OF_RANGE") {
    return "No puedes cambiar la unidad porque el artículo ya tiene movimientos o conteos.";
  }
  if (field === "itemCode" && code === "INVALID_FORMAT") {
    return "Usa letras mayúsculas, números, guion o guion bajo (sin espacios, ej. ART-001).";
  }
  if (field === "body" && code === "UNEXPECTED_PARAMETER") {
    return "El formulario contiene campos no permitidos; las existencias se cambian mediante movimientos.";
  }
  return Object.hasOwn(genericValidationMessages, code)
    ? genericValidationMessages[code]
    : "Revisa este campo. El servidor rechazó su valor.";
}

function translate(body: unknown, status: number) {
  const session = translateSessionError(body, status);
  if (session) return session;
  if (!isRecord(body)) return;

  if (status === 403 && body.code === "FORBIDDEN") {
    return new ItemFailure(body.code, status, "No tienes permiso para esta acción.");
  }
  if (status === 409 && body.code === "ITEM_CODE_TAKEN") {
    const message = "Este código ya está asignado a otro artículo.";
    return new ItemFailure(body.code, status, message, { itemCode: message });
  }
  if (status === 400 && body.code === "ITEM_CODE_IMMUTABLE") {
    const message = "El código del artículo no se puede cambiar.";
    return new ItemFailure(body.code, status, message, { itemCode: message });
  }
  if (status === 409 && body.code === "VERSION_CONFLICT") {
    return new ItemFailure(body.code, status, "Este artículo cambió mientras lo editabas. Actualiza los datos antes de guardar.");
  }
  if (status === 429 && body.code === "RATE_LIMITED") {
    return new ItemFailure(body.code, status, "Espera un momento antes de volver a guardar.");
  }
  if (status === 400 && body.code === "VALIDATION_FAILED") {
    const fields: Record<string, string> = {};
    if (Array.isArray(body.details)) {
      for (const detail of body.details) {
        if (isRecord(detail) && isText(detail.field) && allowedDetailFields.test(detail.field) && isText(detail.code)) {
          fields[detail.field] = fieldMessage(detail.field, detail.code);
        }
      }
    }
    const summary = fields.body ?? "No pudimos guardar el artículo. Revisa los campos indicados y vuelve a intentarlo.";
    return new ItemFailure(body.code, status, summary, fields);
  }
}

function request() {
  return createHttpClient({
    baseUrl: new URL("/api/", window.location.origin).href,
    translateError: translate,
  });
}

const options = { credentials: "same-origin", cache: "no-store" } as const;
const headers = { "Content-Type": "application/json", "X-Omega-Request": "1" };

async function authenticated<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  try {
    const result = await operation;
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted && !isTimeoutError(signal.reason)) throw error;
    if (error instanceof AppError && error.status === 401) {
      window.dispatchEvent(new Event("omega:session-required"));
    }
    throw error;
  }
}

export type ItemListQuery = {
  page: number;
  q?: string;
  isActive?: boolean;
};

export function listItems({ page, q, isActive }: ItemListQuery, signal: AbortSignal): Promise<ItemPage> {
  const offset = (page - 1) * pageSize;
  if (!Number.isInteger(page) || page < 1 || offset > maxInteger) {
    throw new Error("Invalid item page");
  }
  const params = new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
  const trimmed = q?.trim();
  if (trimmed) params.set("q", trimmed);
  if (isActive !== undefined) params.set("isActive", String(isActive));

  return authenticated(
    request()(`items?${params}`, {
      ...options,
      signal,
      action: "cargar los artículos",
      decode: (body, status) => {
        if (status !== 200) throw new Error("Invalid items status");
        return decodeItemPage(body, offset);
      },
    }, { preserveClientErrors: true }),
    signal,
  );
}

export function getItem(id: number, signal: AbortSignal): Promise<Item> {
  return authenticated(
    request()(`items/${id}`, {
      ...options,
      signal,
      action: "cargar el artículo",
      decode: (body, status) => {
        if (status !== 200) throw new Error("Invalid item status");
        return decodeItem(body);
      },
    }, { preserveClientErrors: true }),
    signal,
  );
}

export function createItem(input: ItemCreateInput, signal: AbortSignal): Promise<Item> {
  const payload = {
    itemCode: input.itemCode,
    name: input.name,
    unit: input.unit,
    currentListPrice: input.currentListPrice,
    minimumStock: input.minimumStock,
    criticalStock: input.criticalStock,
    location: input.location,
    description: input.description,
  };
  return authenticated(
    request()("items", {
      ...options,
      signal,
      headers,
      method: "POST",
      action: "guardar el artículo",
      body: JSON.stringify(payload),
      decode: (body, status) => {
        if (status !== 201) throw new Error("Invalid create item status");
        return decodeItem(body);
      },
    }, { preserveClientErrors: true }),
    signal,
  );
}

export function updateItem(
  id: number,
  expectedVersion: number,
  input: Partial<ItemUpdateInput> & { isActive?: boolean },
  signal: AbortSignal,
): Promise<Item> {
  const payload: Record<string, unknown> = { expectedVersion };
  if (input.name !== undefined) payload.name = input.name;
  if (input.unit !== undefined) payload.unit = input.unit;
  if (input.currentListPrice !== undefined) payload.currentListPrice = input.currentListPrice;
  if (input.minimumStock !== undefined) payload.minimumStock = input.minimumStock;
  if (input.criticalStock !== undefined) payload.criticalStock = input.criticalStock;
  if (input.location !== undefined) payload.location = input.location;
  if (input.description !== undefined) payload.description = input.description;
  if (input.isActive !== undefined) payload.isActive = input.isActive;

  return authenticated(
    request()(`items/${id}`, {
      ...options,
      signal,
      headers,
      method: "PATCH",
      action: "actualizar el artículo",
      body: JSON.stringify(payload),
      decode: (body, status) => {
        if (status !== 200) throw new Error("Invalid update item status");
        return decodeItem(body);
      },
    }, { preserveClientErrors: true }),
    signal,
  );
}

export async function listWarehouses(signal: AbortSignal): Promise<WarehouseLookup[]> {
  const limit = 100;
  const collected: WarehouseLookup[] = [];
  let offset = 0;

  for (;;) {
    const page = await authenticated(
      request()(`inventory/lookups?kind=warehouses&limit=${limit}&offset=${offset}`, {
        ...options,
        signal,
        action: "cargar las bodegas",
        decode: (body, status) => {
          if (status !== 200) throw new Error("Invalid warehouse lookup status");
          return decodePageProjection(body, { limit, offset }, maxInteger, decodeWarehouse);
        },
      }, { preserveClientErrors: true }),
      signal,
    );
    collected.push(...page.items);
    if (collected.length >= page.total || page.items.length === 0) break;
    offset += limit;
  }

  return collected;
}

export async function getItemWarehouseBalance(
  warehouseId: number,
  itemId: number,
  signal: AbortSignal,
): Promise<WarehouseBalance | undefined> {
  const page = await authenticated(
    request()(`inventory/balances?warehouseId=${warehouseId}&itemId=${itemId}&limit=1&offset=0`, {
      ...options,
      signal,
      action: "consultar las existencias del artículo",
      decode: (body, status) => {
        if (status !== 200) throw new Error("Invalid balance status");
        return decodeBalancePage(body, warehouseId, 1, 0);
      },
    }, { preserveClientErrors: true }),
    signal,
  );
  return page.items[0];
}

export async function getItemBalanceByCode(
  warehouseId: number,
  itemCode: string,
  signal: AbortSignal,
): Promise<WarehouseBalance> {
  const params = new URLSearchParams({
    warehouseId: String(warehouseId),
    itemCode,
    limit: "1",
    offset: "0",
  });
  const page = await authenticated(
    request()(`inventory/balances?${params}`, {
      ...options,
      signal,
      action: "buscar el artículo por código",
      decode: (body, status) => {
        if (status !== 200) throw new Error("Invalid balance code status");
        return decodeBalancePage(body, warehouseId, 1, 0);
      },
    }, { preserveClientErrors: true }),
    signal,
  );
  if (!page.items[0]) {
    throw new ItemFailure("NOT_FOUND", 404, "No encontramos un artículo con ese código.");
  }
  return page.items[0];
}

export async function getWarehouseBalancesForItems(
  warehouseId: number,
  itemIds: readonly number[],
  signal: AbortSignal,
): Promise<Map<number, string>> {
  const balances = new Map<number, string>();
  if (itemIds.length === 0) return balances;

  const limit = 100;
  const firstPage = await authenticated(
    request()(`inventory/balances?warehouseId=${warehouseId}&limit=${limit}&offset=0`, {
      ...options,
      signal,
      action: "consultar las existencias en bodega",
      decode: (body, status) => {
        if (status !== 200) throw new Error("Invalid balances status");
        return decodeBalancePage(body, warehouseId, limit, 0);
      },
    }, { preserveClientErrors: true }),
    signal,
  );
  for (const row of firstPage.items) {
    balances.set(row.itemId, row.quantity);
  }

  if (firstPage.total > firstPage.items.length) {
    const missingIds = itemIds.filter(id => !balances.has(id));
    const extras = await Promise.all(
      missingIds.map(id => getItemWarehouseBalance(warehouseId, id, signal)),
    );
    for (const row of extras) {
      if (row) balances.set(row.itemId, row.quantity);
    }
  }

  return balances;
}

export function itemError(error: unknown) {
  if (error instanceof AppError) {
    if (error.status === 401) return "Inicia sesión para continuar.";
    if (error.status === 403 && error.code === "FORBIDDEN") return "No tienes permiso para esta acción.";
    if (error.status === 404) return "El artículo no está disponible. Vuelve a la lista.";
    if (error.code === "NETWORK" || error.code === "TIMEOUT" || error.status === 504) {
      return "No pudimos confirmar la respuesta de Omega. Revisa tu conexión y consulta el listado antes de repetir un cambio.";
    }
    if (error.status && error.status >= 500) {
      return "El servidor no pudo completar la solicitud. Consulta el listado antes de repetir un cambio.";
    }
    if (error.status === 413) return "La solicitud es demasiado grande. Reduce el tamaño de los datos y vuelve a intentarlo.";
    if (error.status === 415) return "El servidor no admite el formato enviado. Actualiza la página y solicita ayuda si continúa.";
    if (error.code === "INVALID_RESPONSE") {
      return "La respuesta del servidor no tiene el formato esperado. Consulta el listado antes de repetir un cambio.";
    }
    return error.message;
  }
  return "No pudimos completar la solicitud. Vuelve a intentarlo y solicita ayuda si continúa.";
}
