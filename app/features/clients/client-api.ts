import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import { checkNameOrder, decodePageProjection, isStoredText, isUtcTimestamp, utcInstant } from "../../lib/http/response-data";
import { translateSessionError } from "../auth/session-errors";
import { clientInput, maxInteger, pageSize, type Client, type ClientInput, type ClientPage } from "./client";
import { normalizeRut, normalizeRutSearch } from "./rut";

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
export function listClients(page: number, signal: AbortSignal, q?: string): Promise<ClientListPage> {
  if (q !== undefined) return listClientsForSelector(page, signal, q);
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

type ClientListPage = ClientPage & { searchUnsupported?: true };
class ClientSearchUnsupported extends ClientFailure {}

const clientSearchRetryMs = 5 * 60 * 1000;
let clientSearchUnsupportedUntil = 0;
let clientSearchSessionGeneration = 0;
export const clientSearchUnavailableNotice = "Búsqueda no disponible. Recorre las páginas para elegir un cliente.";
export function isClientSearchUnsupported() { return Date.now() < clientSearchUnsupportedUntil; }
export function resetClientSearchCapability() {
  clientSearchUnsupportedUntil = 0;
  clientSearchSessionGeneration++;
}

if (typeof window !== "undefined") {
  window.addEventListener("omega:session-required", resetClientSearchCapability);
}

function nullableStoredText(value: string | null, max: number) {
  return value === null || isStoredText(value, max);
}

function decodeSelectorClient(value: unknown): Client {
  const client = decodeClient(value);
  const { address, contact, representative, createdAt, updatedAt } = client;
  if (!isUtcTimestamp(createdAt) || !isUtcTimestamp(updatedAt) || utcInstant(updatedAt) < utcInstant(createdAt) ||
      !isStoredText(client.legalName, 200) || !isStoredText(client.businessLine, 200) ||
      !isStoredText(address.line, 250) || !isStoredText(address.commune, 100) || !isStoredText(address.region, 100) ||
      !nullableStoredText(address.postalCode, 20) || !nullableStoredText(client.paymentTerms, 500) ||
      !isStoredText(contact.name, 150) || (contact.email === null && contact.phone === null) ||
      !(contact.email === null || (isStoredText(contact.email, 254) &&
        /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/.test(contact.email))) ||
      !(contact.phone === null || /^\+[1-9][0-9]{7,14}$/.test(contact.phone)) ||
      (representative !== null && (!isStoredText(representative.name, 150) ||
        (representative.rut !== null && normalizeRut(representative.rut) !== representative.rut)))) {
    throw new Error("Invalid selector client");
  }
  return client;
}

function decodeSelectorPage(value: unknown, offset: number): ClientPage {
  const page = decodePageProjection(value, { limit: pageSize, offset }, maxInteger, decodeSelectorClient, true);
  if (new Set(page.items.map(item => item.partyId)).size !== page.items.length ||
      new Set(page.items.map(item => item.rut)).size !== page.items.length) throw new Error("Duplicate client identity");
  // The database determines which names match q under its collation.
  checkNameOrder(page.items, item => item.legalName);
  return page;
}

const searchMessages = {
  REQUIRED: "Ingresa un texto de búsqueda.",
  INVALID_TYPE: "Usa un solo texto de búsqueda.",
  INVALID_FORMAT: "Revisa el formato del texto de búsqueda.",
  OUT_OF_RANGE: "Usa un texto de búsqueda de hasta 100 caracteres.",
};
const pageRangeMessage = "Selecciona una página y un tamaño de lista válidos.";
const queryMessages: Record<string, Record<string, string>> = {
  "query.q": searchMessages,
  "query.limit": {
    INVALID_TYPE: "Indica un solo tamaño de lista.",
    INVALID_FORMAT: "Indica el tamaño de lista con un número entero.",
    OUT_OF_RANGE: pageRangeMessage,
  },
  "query.offset": {
    INVALID_TYPE: "Selecciona una sola página.",
    INVALID_FORMAT: "Revisa el formato de la página seleccionada.",
    OUT_OF_RANGE: pageRangeMessage,
  },
};

function translateSelector(body: unknown, status: number, searching: boolean) {
  const session = translateSessionError(body, status);
  if (session) return session;
  if (status !== 400 || !object(body) || body.code !== "VALIDATION_FAILED") return;
  const details: unknown[] = Array.isArray(body.details) ? body.details : [];
  const [detail] = details;
  const unsupported = searching && details.length === 1 && object(detail) &&
    detail.field === "query" && detail.code === "UNEXPECTED_PARAMETER";
  const generic = "No pudimos cargar los clientes. Revisa los filtros indicados y vuelve a intentarlo.";
  if (unsupported) return new ClientSearchUnsupported(body.code, status, generic);

  const fields: Record<string, string> = {};
  for (const item of details) {
    if (!object(item) || !text(item.field) || !Object.hasOwn(queryMessages, item.field) || !text(item.code)) continue;
    const messages = queryMessages[item.field];
    if (Object.hasOwn(messages, item.code)) fields[item.field] = messages[item.code];
  }
  const message = [...new Set(Object.values(fields))].join(" ") || generic;
  return new ClientFailure(body.code, status, message, fields);
}

export async function listClientsForSelector(page: number, signal: AbortSignal, q?: string): Promise<ClientListPage> {
  signal.throwIfAborted();
  const offset = (page - 1) * pageSize;
  if (!Number.isInteger(page) || page < 1 || offset > maxInteger) {
    throw new ClientFailure("VALIDATION_FAILED", 400, "Selecciona una página válida para cargar los clientes.");
  }
  const search = q?.trim();
  if (search !== undefined) {
    const message = !search ? searchMessages.REQUIRED :
      /\p{Cc}/u.test(search) ? searchMessages.INVALID_FORMAT :
      search.length > 100 ? searchMessages.OUT_OF_RANGE : undefined;
    if (message) throw new ClientFailure("VALIDATION_FAILED", 400, message, { "query.q": message });
  }

  try {
    const result = await searchOrBrowse();
    signal.throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted && !isTimeoutError(signal.reason)) throw signal.reason;
    if (error instanceof AppError && error.status === 401) {
      window.dispatchEvent(new Event("omega:session-required"));
      if (signal.aborted && !isTimeoutError(signal.reason)) throw signal.reason;
    }
    throw error;
  }

  function load(search?: string) {
    const params = new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
    if (search !== undefined) params.set("q", normalizeRutSearch(search));
    const send = createHttpClient({
      baseUrl: new URL("/api/", window.location.origin).href,
      translateError: (body, status) => translateSelector(body, status, search !== undefined),
    });
    return send(`clients?${params}`, {
      ...options, signal,
      action: "cargar los clientes", decode: (body, status) => {
        if (status !== 200) throw new Error("Invalid client list status");
        return decodeSelectorPage(body, offset);
      },
    }, { preserveClientErrors: true });
  }

  async function searchOrBrowse() {
    if (search === undefined) return load();
    if (!isClientSearchUnsupported()) {
      const sessionGeneration = clientSearchSessionGeneration;
      try {
        return await load(search);
      } catch (error) {
        if (!(error instanceof ClientSearchUnsupported) || sessionGeneration !== clientSearchSessionGeneration) throw error;
        signal.throwIfAborted();
        clientSearchUnsupportedUntil = Date.now() + clientSearchRetryMs;
      }
    }
    return { ...await load(), searchUnsupported: true as const };
  }
}

export function clientSelectorError(error: unknown) {
  const retry = "Vuelve a intentar cargar los clientes.";
  if (isTimeoutError(error) || (error instanceof AppError && (error.code === "TIMEOUT" || error.status === 504))) {
    return `Omega tardó demasiado en responder. ${retry}`;
  }
  if (error instanceof AppError) {
    if (error.status === 401) return "Tu sesión terminó. Inicia sesión de nuevo para continuar.";
    if (error.code === "NETWORK") return `No pudimos conectar con Omega. Revisa tu conexión. ${retry}`;
    if (error.code === "INVALID_RESPONSE") return `La respuesta del servidor no tiene el formato esperado. ${retry}`;
    if (error.status === 404) return "No pudimos cargar la lista de clientes. Vuelve a intentarlo.";
    if (error.status === 413) return "La solicitud supera el tamaño permitido.";
    if (error.status !== undefined && error.status >= 500) return `El servidor no pudo completar la solicitud. ${retry}`;
  }
  return clientError(error);
}
