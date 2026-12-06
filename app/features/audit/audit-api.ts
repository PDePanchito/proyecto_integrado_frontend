import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";

export type AuditReference = { kind: string; id: number; label: string | null };
export type AuditActor = { kind: "system" } | { kind: "user"; id: number; displayName: string | null };
export type AuditEvent = {
  id: string;
  occurredAt: string;
  actor: AuditActor;
  module: string;
  action: string;
  entity: string;
  outcome: "success" | "failure";
  record: AuditReference | null;
  related: AuditReference[];
  details: Record<string, unknown>;
};
export type AuditPage<T> = { items: T[]; total: number; limit: number; offset: number };
export type AuditAccount = { id: number; displayName: string };
type FilterKey = "from" | "to" | "actor" | "module" | "action" | "entity" | "recordId" | "movementType";
export type AuditFilterQuery = Partial<Record<FilterKey, string>>;
export type AuditErrorView = { message: string; retry: boolean };

export const auditPageSize = 20;
const accountPageSize = 100;
// Accounts are a short list for FYAG; the cap keeps a faulty total from looping forever.
const maxAccounts = 1_000;
const action = "consultar el historial de auditoría";
const transport = { credentials: "same-origin", cache: "no-store" } as const;

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const positive = (value: unknown): value is number => count(value) && value > 0;
// Codes stay open-ended so a newer event type renders as unrecognized instead of hiding the whole page.
const code = (value: unknown): value is string => typeof value === "string" && /^[a-z]+(?:[._][a-z]+)*$/.test(value);
const uuid = (value: unknown): value is string => typeof value === "string"
  && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const timestamp = (value: unknown): value is string => typeof value === "string"
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));
const nullableText = (value: unknown): value is string | null => value === null || typeof value === "string";

function invalid(): never {
  throw new Error("Unexpected audit response");
}

function decodeReference(value: unknown): AuditReference {
  if (!object(value)) invalid();
  const { kind, id, label } = value;
  if (!code(kind) || !positive(id) || !nullableText(label)) invalid();
  return { kind, id, label };
}

function decodeActor(value: unknown): AuditActor {
  if (!object(value)) invalid();
  const { kind, id, displayName } = value;
  if (kind === "system") return { kind };
  if (kind !== "user" || !positive(id) || !nullableText(displayName)) invalid();
  return { kind, id, displayName };
}

function decodeEvent(value: unknown): AuditEvent {
  if (!object(value)) invalid();
  const { id, occurredAt, actor, module, action, entity, outcome, record, related, details } = value;
  if (!uuid(id) || !timestamp(occurredAt) || !code(module) || !code(action) || !code(entity)
      || (outcome !== "success" && outcome !== "failure") || !Array.isArray(related) || !object(details)) invalid();
  return {
    id, occurredAt, actor: decodeActor(actor), module, action, entity, outcome,
    record: record === null ? null : decodeReference(record), related: related.map(decodeReference), details,
  };
}

function decodeAccount(value: unknown): AuditAccount {
  if (!object(value)) invalid();
  const { id, displayName } = value;
  if (!positive(id) || typeof displayName !== "string") invalid();
  return { id, displayName };
}

function decodePage<T>(body: unknown, decodeItem: (value: unknown) => T): AuditPage<T> {
  if (!object(body)) invalid();
  const { items, total, limit, offset } = body;
  if (!Array.isArray(items) || !count(total) || !positive(limit) || !count(offset) || items.length > limit) invalid();
  return { items: items.map(decodeItem), total, limit, offset };
}

export class AuditFailure extends AppError {
  constructor(code: string, status: number, message: string) {
    super(code, action, message, status);
  }
}

function validationMessage(details: unknown) {
  for (const detail of Array.isArray(details) ? details : []) {
    if (!object(detail)) continue;
    const { field, code: reason } = detail;
    if ((field === "query.from" || field === "query.to") && reason === "INVALID_FORMAT") return "Revisa el formato de la fecha.";
    if (field === "query.to" && reason === "OUT_OF_RANGE") return "La fecha final debe ser posterior a la inicial.";
    if (field === "query.entity" && reason === "REQUIRED") return "Selecciona el tipo de registro para buscar por número.";
    if (field === "query.action" && reason === "REQUIRED") return "Selecciona la acción Movimiento de inventario para filtrar por tipo.";
    if (field === "query.movementType" && reason === "UNEXPECTED_PARAMETER") return "El tipo de movimiento solo aplica a movimientos de inventario.";
    if ((field === "query" || field === "body") && reason === "UNEXPECTED_PARAMETER")
      return "La consulta contiene datos no permitidos. Actualiza la página e inténtalo de nuevo.";
    if (reason === "INVALID_FORMAT" || reason === "OUT_OF_RANGE") return "Revisa el valor seleccionado.";
  }
  return "Revisa los filtros indicados.";
}

const failures: Record<string, readonly [status: number, message: string]> = {
  SESSION_REQUIRED: [401, "Tu sesión terminó. Inicia sesión de nuevo para continuar."],
  FORBIDDEN: [403, "Tu perfil no tiene permiso para consultar el historial de auditoría."],
  AUDIT_UNAVAILABLE: [503, "El historial no está disponible en este momento. Inténtalo más tarde."],
};

export function translateAuditError(body: unknown, status: number) {
  if (!object(body)) return;
  const { code: failure, details } = body;
  if (typeof failure !== "string") return;
  if (status === 400 && failure === "VALIDATION_FAILED") return new AuditFailure(failure, status, validationMessage(details));
  const known = Object.hasOwn(failures, failure) ? failures[failure] : undefined;
  if (known?.[0] === status) return new AuditFailure(failure, status, known[1]);
}

export function auditErrorView(error: unknown): AuditErrorView {
  if (error instanceof AuditFailure) {
    return { message: error.message, retry: error.code === "AUDIT_UNAVAILABLE" };
  }
  const view = (message: string) => ({ message, retry: true });
  if (error instanceof AppError) {
    if (error.code === "NETWORK") {
      return view(navigator.onLine === false
        ? "Tu dispositivo está sin conexión. Conéctate a internet e inténtalo de nuevo."
        : "No pudimos conectar con Omega. Revisa tu conexión e inténtalo de nuevo.");
    }
    if (error.code === "TIMEOUT" || error.status === 408 || error.status === 504) return view("Omega tardó demasiado en responder. Inténtalo de nuevo.");
    if (error.code === "INVALID_RESPONSE") return view("Omega recibió una respuesta inesperada del historial. Inténtalo más tarde.");
    if (error.status !== undefined && error.status >= 500) return view("No pudimos cargar el historial. Inténtalo más tarde.");
  }
  return view("No pudimos completar la solicitud. Inténtalo de nuevo.");
}

function client() {
  return createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href, translateError: translateAuditError });
}

async function authenticated<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!signal.aborted && error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
    throw error;
  }
}

export function listAuditEvents(filters: AuditFilterQuery, page: number, signal: AbortSignal) {
  const params = new URLSearchParams(Object.entries(filters).flatMap(([key, value]) => (value ? [[key, value]] : [])));
  params.set("limit", String(auditPageSize));
  params.set("offset", String((page - 1) * auditPageSize));
  return authenticated(() => client()(`audit/events?${params}`, {
    ...transport, signal, action, decode: body => decodePage(body, decodeEvent),
  }), signal);
}

export function listAuditAccounts(signal: AbortSignal) {
  return authenticated(() => readAccounts(signal), signal);
}

async function readAccounts(signal: AbortSignal) {
  const request = client();
  const accounts = new Map<number, AuditAccount>();
  for (let offset = 0; offset < maxAccounts; offset += accountPageSize) {
    const params = new URLSearchParams({ limit: String(accountPageSize), offset: String(offset) });
    const page = await request(`audit/actors?${params}`, {
      ...transport, signal, action: "cargar los responsables", decode: body => decodePage(body, decodeAccount),
    });
    // A new account can shift the name order between pages; the map drops the repeated entry.
    for (const account of page.items) accounts.set(account.id, account);
    if (page.items.length < accountPageSize || offset + accountPageSize >= page.total) break;
  }
  return [...accounts.values()];
}
