import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";
import { translateSessionError } from "../auth/session-errors";
import { clientInput, maxInteger, pageSize, type Client, type ClientInput, type ClientPage } from "./client";
import { normalizeRut } from "./rut";

const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const integer = (value: unknown, min = 1): value is number => Number.isInteger(value) && Number(value) >= min && Number(value) <= maxInteger;
const text = (value: unknown): value is string => typeof value === "string";
const nullableText = (value: unknown) => value === null || text(value);
function date(value: unknown, legacy: boolean) {
  const utc = legacy ? /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/ : /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|\+00:00)$/;
  if (!text(value) || !utc.test(value) || !Number.isFinite(Date.parse(value))) return false;
  if (legacy) return true;
  const day = value.slice(0, 10);
  return new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}
function validLegalName(value: string) {
  return value.trim().length > 0 && [...value].length <= 200 && !/\p{Cc}/u.test(value);
}
function decodeClient(value: unknown, mode: "directory" | "record" = "record"): Client {
  if (!object(value) || !integer(value.id) || !integer(value.partyId) || !integer(value.version) ||
      !text(value.rut) || normalizeRut(value.rut) !== value.rut || !text(value.legalName) || !text(value.businessLine) ||
      !object(value.address) || !["line", "commune", "region"].every(key => text(value.address && (value.address as Record<string, unknown>)[key])) ||
      !nullableText(value.address.postalCode) || !object(value.contact) || !text(value.contact.name) ||
      !nullableText(value.contact.email) || !nullableText(value.contact.phone) || !nullableText(value.paymentTerms) ||
      !(value.representative === null || (object(value.representative) && text(value.representative.name) && nullableText(value.representative.rut))) ||
      !date(value.createdAt, mode === "directory") || !date(value.updatedAt, mode === "directory")) throw new Error("Invalid client response");
  return value as Client;
}
function decodePage(value: unknown, offset: number, mode: "directory" | "selector"): ClientPage {
  if (!object(value) || !Array.isArray(value.items) || !integer(value.total, 0) || value.limit !== pageSize || value.offset !== offset ||
      value.items.length > pageSize || value.items.length > value.total) throw new Error("Invalid client page");
  const items = value.items.map(item => decodeClient(item, mode === "directory" ? "directory" : "record"));
  if (mode === "selector") {
    if (items.length !== Math.max(0, Math.min(pageSize, value.total - offset))) throw new Error("Invalid client page count");
    if (items.some(item => !validLegalName(item.legalName))) throw new Error("Invalid client legal name in page");
    if (new Set(items.map(item => item.id)).size !== items.length) throw new Error("Duplicate client ID in page");
  }
  return { items, total: value.total, limit: pageSize, offset };
}
export class ClientFailure extends AppError {
  constructor(code: string, status: number, message: string, readonly fields: Record<string, string> = {}) {
    super(code, "actualizar el cliente", message, status);
  }
}
class ClientSearchUnsupported extends ClientFailure {}
let clientSearchUnsupported = false;
export const clientSearchUnavailableNotice = "Búsqueda no disponible. Recorre las páginas para elegir un cliente.";
export function isClientSearchUnsupported() { return clientSearchUnsupported; }
export function resetClientSearchCapability() { clientSearchUnsupported = false; }

type ClientRequest = "record" | "list" | "search";
type ClientListPage = ClientPage & { searchUnsupported?: true };

function listFieldMessage(operation: "list" | "search", field: unknown, code: unknown) {
  if (field === "query" || field === "body") {
    if (code === "UNEXPECTED_PARAMETER") return "La solicitud contiene campos no permitidos. Actualiza la página e inténtalo de nuevo.";
  } else if (field === "query.limit" || field === "query.offset") {
    if (code === "OUT_OF_RANGE") return "Selecciona una página y un tamaño de lista válidos.";
    if (code === "INVALID_TYPE") return "Revisa el tipo de dato de este campo.";
    if (code === "INVALID_FORMAT") return "Revisa el formato de este campo.";
  } else if (operation === "search" && field === "query.q") {
    if (code === "REQUIRED") return "Ingresa un término para buscar clientes.";
    if (code === "OUT_OF_RANGE") return "Usa como máximo 100 caracteres para buscar clientes.";
    if (code === "INVALID_TYPE" || code === "INVALID_FORMAT") return "Revisa el formato de la búsqueda de clientes.";
  }
}

function translate(body: unknown, status: number, operation: ClientRequest) {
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
      if (!object(detail) || !text(detail.field)) continue;
      if (operation !== "record") {
        const message = listFieldMessage(operation, detail.field, detail.code);
        if (message) fields[detail.field] = message;
      } else if (/^(rut|legalName|businessLine|paymentTerms|version|body|address(\.(line|commune|region|postalCode))?|contact(\.(name|email|phone))?|representative(\.(name|rut))?)$/.test(detail.field))
        fields[detail.field === "contact" ? "contact.email" : detail.field] = detail.field === "contact" && detail.code === "REQUIRED"
          ? "Ingresa un correo electrónico o un teléfono de contacto." : text(detail.code) && Object.hasOwn(messages, detail.code) ? messages[detail.code] : "Revisa este campo. El servidor rechazó su valor.";
    }
    // B4 Failures and Spanish UI behavior reports unknown parameters at the containing query.
    // The legacy search response contains that detail alone.
    const details = Array.isArray(body.details) ? body.details : [];
    const [detail] = details;
    const unsupported = operation === "search" && Object.keys(body).length === 2 && details.length === 1 && object(detail) &&
      Object.keys(detail).length === 2 && detail.field === "query" && detail.code === "UNEXPECTED_PARAMETER";
    const Failure = unsupported ? ClientSearchUnsupported : ClientFailure;
    const message = operation === "record" ? "No pudimos guardar el cliente. Revisa los campos indicados y vuelve a intentarlo."
      : "No pudimos cargar los clientes. Revisa los filtros indicados y vuelve a intentarlo.";
    return new Failure(body.code, status, message, fields);
  }
}
function request(operation: ClientRequest = "record") {
  return createHttpClient({
    baseUrl: new URL("/api/", window.location.origin).href,
    translateError: (body, status) => translate(body, status, operation),
  });
}
const options = { credentials: "same-origin", cache: "no-store" } as const;
const headers = { "Content-Type": "application/json", "X-Omega-Request": "1" };
async function authenticated<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  try { return await operation; }
  catch (error) {
    if (!signal.aborted && error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
    throw error;
  }
}
export function listClients(page: number, signal: AbortSignal, q?: string): Promise<ClientListPage> {
  return q === undefined ? loadClients(page, signal, "directory") : listClientsForSelector(page, signal, q);
}

// Omit q for the selector's initial page or when clearing its search.
export function listClientsForSelector(page: number, signal: AbortSignal, q?: string): Promise<ClientListPage> {
  return loadClients(page, signal, "selector", q);
}

function loadClients(page: number, signal: AbortSignal, mode: "directory" | "selector", q?: string): Promise<ClientListPage> {
  const offset = (page - 1) * pageSize;
  if (!Number.isInteger(page) || page < 1 || offset > maxInteger) throw new Error("Invalid client page");
  const path = `clients?limit=${pageSize}&offset=${offset}`;
  const load = async (url: string, operation: "list" | "search") => {
    signal.throwIfAborted();
    const result = await authenticated(request(operation)(url, {
      ...options, signal, preserveUnauthorizedStatus: true, action: "cargar los clientes", decode: (body, status) => {
        if (mode === "selector" && status !== 200) throw new Error("Invalid client list status");
        return decodePage(body, offset, mode);
      },
    }), signal);
    signal.throwIfAborted();
    return result;
  };
  if (q === undefined) return load(path, "list");

  const search = q.trim();
  if (!search || /\p{Cc}/u.test(search) || [...search].length > 100) {
    const message = !search ? "Completa este campo." : "Revisa el formato o largo de la búsqueda.";
    return Promise.reject(new ClientFailure("VALIDATION_FAILED", 400, "Revisa los filtros indicados.", { "query.q": message }));
  }
  const browse = async (): Promise<ClientListPage> => ({ ...await load(path, "list"), searchUnsupported: true });
  if (clientSearchUnsupported) return browse();

  return load(`${path}&${new URLSearchParams({ q: search })}`, "search").catch(error => {
    signal.throwIfAborted();
    if (!(error instanceof ClientSearchUnsupported)) throw error;
    clientSearchUnsupported = true;
    return browse();
  });
}
export function getClient(id: number, signal: AbortSignal) {
  return authenticated(request()("clients/" + id, { ...options, signal, action: "cargar la ficha del cliente", decode: body => decodeClient(body) }), signal);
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
