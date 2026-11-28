import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";
import { translateSessionError } from "../auth/session-errors";
import { clientInput, maxInteger, pageSize, type Client, type ClientInput, type ClientPage } from "./client";
import { normalizeRut } from "./rut";

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const integer = (value: unknown, min = 1): value is number => Number.isInteger(value) && Number(value) >= min && Number(value) <= maxInteger;
const text = (value: unknown): value is string => typeof value === "string";
const nullableText = (value: unknown) => value === null || text(value);
const date = (value: unknown) => text(value) && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value) && Number.isFinite(Date.parse(value));
function decodeClient(value: unknown): Client {
  if (!object(value) || !integer(value.id) || !integer(value.partyId) || !integer(value.version) ||
      !text(value.rut) || normalizeRut(value.rut) !== value.rut || !text(value.legalName) || !text(value.businessLine) ||
      !object(value.address) || !["line", "commune", "region"].every(key => text(value.address && (value.address as Record<string, unknown>)[key])) ||
      !nullableText(value.address.postalCode) || !object(value.contact) || !text(value.contact.name) ||
      !nullableText(value.contact.email) || !nullableText(value.contact.phone) || !nullableText(value.paymentTerms) ||
      !(value.representative === null || (object(value.representative) && text(value.representative.name) && nullableText(value.representative.rut))) ||
      !date(value.createdAt) || !date(value.updatedAt)) throw new Error("Invalid client response");
  return value as Client;
}
function decodePage(value: unknown, offset: number): ClientPage {
  if (!object(value) || !Array.isArray(value.items) || !integer(value.total, 0) || value.limit !== pageSize || value.offset !== offset ||
      value.items.length > pageSize || value.items.length > value.total) throw new Error("Invalid client page");
  return { items: value.items.map(decodeClient), total: value.total, limit: pageSize, offset };
}
export class ClientFailure extends AppError {
  constructor(code: string, status: number, message: string, readonly fields: Record<string, string> = {}) {
    super(code, "actualizar el cliente", message, status);
  }
}
function translate(body: unknown, status: number) {
  const session = translateSessionError(body, status);
  if (session) return session;
  if (!object(body)) return;
  if (status === 409 && body.code === "VERSION_CONFLICT")
    return new ClientFailure(body.code, status, "Otra persona actualizó esta ficha. Conservamos tus cambios aquí. Abre la versión actual antes de volver a editar o eliminar.");
  if (status === 409 && body.code === "CLIENT_IN_USE")
    return new ClientFailure(body.code, status, "No puedes eliminar este cliente porque tiene registros asociados. Conserva su ficha y solicita ayuda a Administración y Finanzas.");
  if (status === 400 && body.code === "VALIDATION_FAILED") {
    const fields: Record<string, string> = {};
    const messages: Record<string, string> = {
      REQUIRED: "Completa este campo.", INVALID_TYPE: "Revisa el tipo de dato de este campo.", INVALID_FORMAT: "Revisa el formato de este campo.",
      OUT_OF_RANGE: "El valor supera el largo o rango permitido.", UNEXPECTED_PARAMETER: "Actualiza la página: la solicitud contiene campos no permitidos.",
      DUPLICATE: "Este RUT ya está registrado, incluso si su ficha fue eliminada. Revisa el listado o contacta a la persona administradora.",
    };
    if (Array.isArray(body.details)) for (const detail of body.details) {
      if (object(detail) && text(detail.field) && /^(rut|legalName|businessLine|paymentTerms|version|body|address(\.(line|commune|region|postalCode))?|contact(\.(name|email|phone))?|representative(\.(name|rut))?)$/.test(detail.field))
        fields[detail.field === "contact" ? "contact.email" : detail.field] = detail.field === "contact" && detail.code === "REQUIRED"
          ? "Ingresa un correo electrónico o un teléfono de contacto." : text(detail.code) && Object.hasOwn(messages, detail.code) ? messages[detail.code] : "Revisa este campo. El servidor rechazó su valor.";
    }
    return new ClientFailure(body.code, status, "No pudimos guardar el cliente. Revisa los campos indicados y vuelve a intentarlo.", fields);
  }
}
function request() { return createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href, translateError: translate }); }
const options = { credentials: "same-origin", cache: "no-store" } as const;
const headers = { "Content-Type": "application/json", "X-Omega-Request": "1" };
async function authenticated<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  try { return await operation; }
  catch (error) {
    if (!signal.aborted && error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
    throw error;
  }
}
export function listClients(page: number, signal: AbortSignal) {
  const offset = (page - 1) * pageSize;
  if (!Number.isInteger(page) || page < 1 || offset > maxInteger) throw new Error("Invalid client page");
  return authenticated(request()(`clients?limit=${pageSize}&offset=${offset}`, { ...options, signal, action: "cargar los clientes", decode: body => decodePage(body, offset) }), signal);
}
export function getClient(id: number, signal: AbortSignal) {
  return authenticated(request()("clients/" + id, { ...options, signal, action: "cargar la ficha del cliente", decode: decodeClient }), signal);
}
export function saveClient(input: ClientInput, current: Client | undefined, contactOnly: boolean, signal: AbortSignal) {
  const editable = clientInput(input);
  const payload = contactOnly && current ? { contact: editable.contact } : editable;
  return authenticated(request()(current ? "clients/" + current.id : "clients", {
    ...options, signal, headers, action: "guardar el cliente", method: current ? "PATCH" : "POST",
    body: JSON.stringify(current ? { ...payload, version: current.version } : payload),
    decode: (body, status) => { if (status !== (current ? 200 : 201)) throw new Error("Invalid save status"); return decodeClient(body); },
  }), signal);
}
export function deleteClient(client: Client, signal: AbortSignal) {
  return authenticated(request()("clients/" + client.id, { ...options, signal, headers, method: "DELETE", action: "eliminar el cliente",
    body: JSON.stringify({ version: client.version }), decode: (_body, status) => { if (status !== 204) throw new Error("Invalid delete status"); },
  }), signal);
}
export function clientError(error: unknown) {
  if (error instanceof AppError) {
    if (error.status === 404) return "El cliente no está disponible. Vuelve al listado y selecciona otro registro.";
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
