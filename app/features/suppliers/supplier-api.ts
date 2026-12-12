import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import { translateSessionError } from "../auth/session-errors";
import { maxInteger, pageSize } from "../clients/client";
import { normalizeRut } from "../clients/rut";
import {
  bankAccountTypes, sameBankAccount, type Supplier, type SupplierFormMode, type SupplierInput, type SupplierPage,
} from "./supplier";
import { supplierMessages } from "./supplier-validation";

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const integer = (value: unknown, min = 1): value is number => Number.isInteger(value) && Number(value) >= min && Number(value) <= maxInteger;
const text = (value: unknown): value is string => typeof value === "string";
const nullableText = (value: unknown) => value === null || text(value);
const date = (value: unknown) => text(value) && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value) && Number.isFinite(Date.parse(value));
const bankAccount = (value: unknown) => value === null || (object(value) && text(value.bank) &&
  (bankAccountTypes as readonly unknown[]).includes(value.accountType) && text(value.accountNumber));
function decodeSupplier(value: unknown): Supplier {
  if (!object(value) || !integer(value.id) || !integer(value.partyId) || !integer(value.version) ||
      !text(value.supplierCode) || !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(value.supplierCode) ||
      !text(value.rut) || normalizeRut(value.rut) !== value.rut || !text(value.legalName) || !text(value.businessLine) ||
      !object(value.contact) || !text(value.contact.name) || !nullableText(value.contact.email) || !nullableText(value.contact.phone) ||
      !Number.isInteger(value.paymentDays) || Number(value.paymentDays) < 0 || Number(value.paymentDays) > 365 ||
      !nullableText(value.paymentTerms) || typeof value.isActive !== "boolean" ||
      (Object.hasOwn(value, "bankAccount") && !bankAccount(value.bankAccount)) ||
      !date(value.createdAt) || !date(value.updatedAt)) throw new Error("Invalid supplier response");
  return value as Supplier;
}
function decodePage(value: unknown, offset: number): SupplierPage {
  if (!object(value) || !Array.isArray(value.items) || !integer(value.total, 0) || value.limit !== pageSize || value.offset !== offset ||
      value.items.length > pageSize || value.items.length > value.total) throw new Error("Invalid supplier page");
  return { items: value.items.map(decodeSupplier), total: value.total, limit: pageSize, offset };
}
export class SupplierFailure extends AppError {
  constructor(code: string, status: number, message: string, readonly fields: Record<string, string> = {}) {
    super(code, "actualizar el proveedor", message, status);
  }
}
const messages: Record<string, string> = {
  REQUIRED: "Completa este campo.", INVALID_TYPE: "Revisa el tipo de dato de este campo.", INVALID_FORMAT: "Revisa el formato de este campo.",
  OUT_OF_RANGE: "El valor supera el largo o rango permitido.", UNEXPECTED_PARAMETER: "Actualiza la página: la solicitud contiene campos no permitidos.",
};
const fieldMessages: Record<string, Record<string, string>> = {
  rut: { DUPLICATE: "Este RUT ya está registrado como proveedor. Revisa el proveedor existente." },
  supplierCode: { DUPLICATE: "Este código ya está asignado a otro proveedor.", INVALID_FORMAT: supplierMessages.supplierCode },
  paymentDays: { OUT_OF_RANGE: supplierMessages.paymentDays, INVALID_TYPE: supplierMessages.paymentDays },
  "bankAccount.accountType": { INVALID_FORMAT: supplierMessages.accountType },
  "bankAccount.accountNumber": { INVALID_FORMAT: supplierMessages.accountNumber },
};
function translate(body: unknown, status: number, editing = false) {
  const session = translateSessionError(body, status);
  if (session) return session;
  if (!object(body)) return;
  if (status === 409 && body.code === "VERSION_CONFLICT")
    return new SupplierFailure(body.code, status, "Este proveedor cambió mientras lo editabas. Conservamos tus cambios aquí. Abre la versión actual y revisa los cambios antes de volver a guardar.");
  if (status === 400 && body.code === "VALIDATION_FAILED") {
    const fields: Record<string, string> = {};
    if (Array.isArray(body.details)) for (const detail of body.details) {
      if (!object(detail) || !text(detail.field) || !text(detail.code) ||
          !/^(supplierCode|rut|legalName|businessLine|paymentDays|paymentTerms|isActive|version|body|contact(\.(name|email|phone))?|bankAccount(\.(bank|accountType|accountNumber))?)$/.test(detail.field)) continue;
      const field = detail.field === "contact" ? "contact.email" : detail.field === "bankAccount" ? "bankAccount.bank" : detail.field;
      fields[field] = detail.field === "contact" && detail.code === "REQUIRED" ? "Ingresa un correo electrónico o un teléfono de contacto."
        : editing && field === "rut" && detail.code === "DUPLICATE" ? "Este RUT pertenece a otro registro. Revisa el RUT antes de guardar."
        : fieldMessages[field]?.[detail.code] ?? (Object.hasOwn(messages, detail.code) ? messages[detail.code] : "Revisa este campo. El servidor rechazó su valor.");
    }
    return new SupplierFailure(body.code, status, "No pudimos guardar el proveedor. Revisa los campos indicados y vuelve a intentarlo.", fields);
  }
}
function request(editing = false) { return createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href, translateError: (body, status) => translate(body, status, editing) }); }
const options = { credentials: "same-origin", cache: "no-store" } as const;
const headers = { "Content-Type": "application/json", "X-Omega-Request": "1" };
// The shared deadline keeps a received 401 even when its body stalls, so the session still ends.
const deadline = { preserveClientErrors: true } as const;
async function authenticated<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  try {
    const result = await operation;
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted && !isTimeoutError(signal.reason)) throw error;
    if (error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
    throw error;
  }
}
export type SupplierListQuery = { page: number; q?: string; isActive?: boolean };
export function listSuppliers({ page, q, isActive }: SupplierListQuery, signal: AbortSignal): Promise<SupplierPage> {
  const offset = (page - 1) * pageSize;
  if (!Number.isInteger(page) || page < 1 || offset > maxInteger) throw new Error("Invalid supplier page");
  const params = new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
  const search = q?.trim();
  if (search) params.set("q", search);
  if (isActive !== undefined) params.set("isActive", String(isActive));
  return authenticated(request()(`suppliers?${params}`, {
    ...options, signal, action: "cargar el listado de proveedores", decode: body => decodePage(body, offset),
  }, deadline), signal);
}
export function getSupplier(id: number, signal: AbortSignal) {
  return authenticated(request()("suppliers/" + id, { ...options, signal, action: "cargar la ficha del proveedor", decode: decodeSupplier }, deadline), signal);
}
function payload(value: SupplierInput, current: Supplier | undefined, mode: SupplierFormMode) {
  const contact = { name: value.contact.name, email: value.contact.email, phone: value.contact.phone };
  if (mode === "contact") return { contact };
  const { rut, legalName, businessLine, paymentDays, paymentTerms } = value;
  const fields = { rut, legalName, businessLine, contact, paymentDays, paymentTerms };
  const account = value.bankAccount && { bank: value.bankAccount.bank, accountType: value.bankAccount.accountType, accountNumber: value.bankAccount.accountNumber };
  if (!current) return { supplierCode: value.supplierCode, ...fields, bankAccount: account ?? null };
  // Resend bank data only when it changed, so an ordinary edit never transmits the account number again.
  const changed = account !== undefined && current.bankAccount !== undefined && !sameBankAccount(account, current.bankAccount);
  return changed ? { ...fields, bankAccount: account } : fields;
}
export function saveSupplier(value: SupplierInput, current: Supplier | undefined, mode: SupplierFormMode, signal: AbortSignal) {
  const body = payload(value, current, mode);
  return authenticated(request(Boolean(current))(current ? "suppliers/" + current.id : "suppliers", {
    ...options, signal, headers, action: "guardar el proveedor", method: current ? "PATCH" : "POST",
    body: JSON.stringify(current ? { ...body, version: current.version } : body),
    decode: (response, status) => { if (status !== (current ? 200 : 201)) throw new Error("Invalid save status"); return decodeSupplier(response); },
  }, deadline), signal);
}
export function setSupplierActive(supplier: Supplier, isActive: boolean, signal: AbortSignal) {
  return authenticated(request(true)("suppliers/" + supplier.id, {
    ...options, signal, headers, method: "PATCH", action: isActive ? "reactivar el proveedor" : "desactivar el proveedor",
    body: JSON.stringify({ isActive, version: supplier.version }),
    decode: (response, status) => { if (status !== 200) throw new Error("Invalid save status"); return decodeSupplier(response); },
  }, deadline), signal);
}
export function supplierError(error: unknown) {
  if (error instanceof AppError) {
    if (error.status === 404) return "El proveedor no está disponible. Vuelve al listado y selecciona otro registro.";
    if (error.code === "NETWORK" || error.code === "TIMEOUT" || error.status === 504)
      return "No pudimos confirmar la respuesta de Omega. Revisa tu conexión y consulta el listado antes de repetir un cambio.";
    if (error.status && error.status >= 500) return "El servidor no pudo completar la solicitud. Consulta el listado antes de repetir un cambio.";
    if (error.status === 413) return "La solicitud es demasiado grande. Reduce el tamaño de los datos y vuelve a intentarlo.";
    if (error.status === 415) return "El servidor no admite el formato enviado. Actualiza la página y solicita ayuda si continúa.";
    if (error.code === "INVALID_RESPONSE") return "La respuesta del servidor no tiene el formato esperado. Consulta el listado antes de repetir un cambio.";
    return error.message;
  }
  return "No pudimos completar la solicitud. Vuelve a intentarlo y solicita ayuda si continúa.";
}
