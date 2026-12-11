import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import { decodePageProjection, utcInstant } from "../../lib/http/response-data";
import { canReadSheets, decodeSheet, decodeSheetSummary, isSheetDescription, sheetId, type ServiceSheet, type SheetScope } from "./sheet";
import { decodeSheetOptions, type SheetCatalog } from "./sheet-options";
import { decodeSavedEvidence } from "./sheet-saved-evidence";
import { evidencePatch, type SheetEvidence } from "./sheet-evidence";
import { SheetInputError, workPatch, type SheetWork } from "./sheet-work";

import { decodeHistoryVersion, decodeCorrection } from "./sheet-history-data";
import { decodeApproval, submissionValidation } from "./sheet-submission";

export class SheetFailure extends AppError {
  constructor(code: string, message: string, readonly recovery: "retry" | "reload" | "terminal" | "input", status?: number) {
    super(code, "gestionar la hoja de servicio", message, status);
  }
}
const failures: Record<string, [number, string, SheetFailure["recovery"]]> = {
  VALIDATION_FAILED: [400, "Revisa la descripción, las horas, el checklist, los materiales y las evidencias antes de guardar.", "input"],
  FORBIDDEN: [403, "Tu perfil no tiene permiso para realizar esta acción.", "terminal"],
  NOT_FOUND: [404, "La hoja o la obra no está disponible.", "terminal"],
  VERSION_CONFLICT: [409, "La hoja cambió. Recarga los datos y revisa tus cambios.", "reload"],
  JOB_CLOSED: [409, "La obra está finalizada y no admite cambios de hojas.", "reload"],
  FILE_IMMUTABLE: [409, "Una evidencia está protegida. Recarga la hoja y consulta sus archivos.", "reload"],
  SHEET_NOT_APPROVED: [409, "Ya existe un borrador. Consulta la hoja actual antes de crear otra corrección.", "reload"],
  SHEET_IMMUTABLE: [409, "La hoja aprobada está protegida y no se puede editar.", "reload"],
  IDEMPOTENCY_KEY_REUSED: [409, "La operación ya se utilizó. Consulta las hojas antes de continuar.", "reload"],
  LABOR_RATE_NOT_CONFIGURED: [409, "Falta una tarifa aplicable. Solicita a Gerencia que la configure antes de volver a enviar.", "input"],
  STORAGE_NOT_CONFIGURED: [503, "No se pudo verificar la evidencia almacenada. Reintenta el mismo envío más tarde.", "retry"],
  STORAGE_UNAVAILABLE: [503, "No se pudo verificar la evidencia almacenada. Reintenta el mismo envío más tarde.", "retry"],
  PAYLOAD_TOO_LARGE: [413, "El borrador supera el tamaño que admite el servidor.", "input"],
};
function translate(body: unknown, status: number) {
  const code = typeof body === "object" && body !== null && "code" in body ? body.code : undefined;
  const known = typeof code === "string" && Object.hasOwn(failures, code) ? failures[code] : undefined;
  return known?.[0] === status ? new SheetFailure(code as string, code === "VALIDATION_FAILED" ? submissionValidation(body) ?? known[1] : known[1], known[2], status) : undefined;
}
export function sheetFeedback(error: unknown, write = false) {
  if (error instanceof SheetInputError) return { message: error.message, recovery: "input" as const };
  if (error instanceof AppError && error.status === 401) return { message: "Tu sesión terminó. Inicia sesión de nuevo.", recovery: "terminal" as const };
  if (error instanceof AppError && (error.status === 403 || error.status === 404))
    return { message: error.status === 403 ? failures.FORBIDDEN[1] : failures.NOT_FOUND[1], recovery: "terminal" as const };
  if (error instanceof SheetFailure) return { message: error.message, recovery: error.recovery };
  return { message: write ? "No pudimos confirmar el guardado. Recarga la hoja y revisa sus datos antes de guardar otra vez."
    : "No pudimos cargar las hojas. Revisa tu conexión y vuelve a intentarlo.", recovery: write ? "reload" as const : "retry" as const };
}
function invalid(message = "Revisa la descripción y las horas. Usa punto decimal y hasta tres decimales."): never {
  throw new SheetFailure("INVALID_INPUT", message, "input");
}
export function sheetBasics(description: string, hours: string) {
  if (typeof description !== "string" || typeof hours !== "string" || !isSheetDescription(description)) invalid();
  const value = hours.trim();
  if (value && !/^\d{1,15}(?:\.\d{1,3})?$/.test(value)) invalid();
  const [whole, fraction = ""] = value.split(".");
  return { description: description.trim() || null, hours: value ? `${whole.replace(/^0+(?=\d)/, "")}.${fraction.padEnd(3, "0")}` : null };
}
export function createSheetsApi(options: { fetcher?: typeof fetch; timeoutMs?: number } = {}) {
  async function send<T>(path: string, scope: SheetScope, signal: AbortSignal, decode: (body: unknown) => T,
    method = "GET", payload?: object, key?: string, validateResponse?: (value: T, response: Response) => void, expectedStatus = method === "POST" ? 201 : 200) {
    signal.throwIfAborted();
    if (!sheetId.safeParse(scope.jobId).success || !sheetId.safeParse(scope.userId).success || !canReadSheets(scope.role)) invalid("No tienes acceso a las hojas de esta obra.");
    if (method !== "GET" && scope.role !== "technician") invalid("Solo el técnico autor puede guardar una hoja.");
    const body = payload ? JSON.stringify(payload) : undefined;
    if (body && new TextEncoder().encode(body).length > 100 * 1024) invalid("El borrador supera el tamaño que admite el servidor.");
    const request = createHttpClient({ ...options, baseUrl: new URL("/api/", window.location.origin).href, translateError: translate });
    try {
      const result = await request(path, { method, signal, credentials: "same-origin", cache: "no-store", body,
        ...(body && { headers: { "Content-Type": "application/json", "X-Omega-Request": "1", ...(key && { "Idempotency-Key": key }) } }),
        action: "gestionar la hoja de servicio", decode: (value, status) => {
          if (status !== expectedStatus) throw new Error("Invalid sheet response status");
          return decode(value);
        } }, { preserveClientErrors: true, validateResponse });
      signal.throwIfAborted(); return result;
    } catch (error) {
      if (signal.aborted && !isTimeoutError(signal.reason)) throw signal.reason;
      if (error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
      throw error;
    }
  }
  function update(scope: SheetScope, current: ServiceSheet, signal: AbortSignal, patch: (snapshot: ServiceSheet) => Partial<ServiceSheet["currentVersion"]>) {
    signal.throwIfAborted();
    if (scope.role !== "technician") invalid("Solo el técnico autor puede guardar una hoja.");
    const snapshot = decodeSheet(current, scope, current.id), original = snapshot.currentVersion;
    if (original.status !== "draft") return Promise.reject(new SheetFailure("SHEET_IMMUTABLE", "La hoja aprobada no se puede editar.", "terminal"));
    const input = patch(snapshot);
    const changed = Object.entries(input).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key as keyof typeof original]));
    if (!changed) return Promise.resolve(snapshot);
    return send(`service-sheets/${snapshot.id}`, scope, signal, body => {
      const value = decodeSheet(body, scope, snapshot.id), next = value.currentVersion;
      const preserved = (Object.keys(original) as (keyof typeof original)[])
        .filter(key => ![...Object.keys(input), "updatedAt"].includes(key));
      if (value.version !== snapshot.version + 1 || value.currentVersionId !== snapshot.currentVersionId ||
        JSON.stringify(value.versionIds) !== JSON.stringify(snapshot.versionIds) || value.author.id !== snapshot.author.id ||
        utcInstant(value.createdAt) !== utcInstant(snapshot.createdAt) || utcInstant(value.updatedAt) < utcInstant(snapshot.updatedAt) ||
        utcInstant(next.updatedAt) !== utcInstant(value.updatedAt) || utcInstant(next.updatedAt) < utcInstant(original.updatedAt) ||
        Object.entries(input).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(next[key as keyof typeof next])) || preserved.some(key => JSON.stringify(original[key]) !== JSON.stringify(next[key]))) throw new Error("Invalid saved draft");
      return value;
    }, "PATCH", { expectedVersion: snapshot.version, ...input });
  }
  return {
    options: (scope: SheetScope, q: string, offset: number, signal: AbortSignal) => {
      const query = q.trim();
      if (query.length > 100 || !Number.isInteger(offset) || offset < 0 || offset > 2147483647)
        return Promise.reject(new SheetInputError("Busca materiales con hasta 100 caracteres y una página válida."));
      const params = new URLSearchParams({ limit: "20", offset: String(offset) });
      if (query) params.set("q", query);
      return send(`service-sheet-options?${params}`, scope, signal, body => decodeSheetOptions(body, offset));
    },
    list: (scope: SheetScope, offset: number, signal: AbortSignal) => {
      if (!Number.isInteger(offset) || offset < 0 || offset > 2147483647) return Promise.reject(new SheetFailure("INVALID_PAGE", "La página no es válida.", "input"));
      return send(`jobs/${scope.jobId}/service-sheets?limit=20&offset=${offset}`, scope, signal, body => {
        const page = decodePageProjection(body, { limit: 20, offset }, Number.MAX_SAFE_INTEGER, item => decodeSheetSummary(item, scope));
        for (let i = 1; i < page.items.length; i++) {
          const before = page.items[i - 1], after = page.items[i];
          if (utcInstant(before.createdAt) < utcInstant(after.createdAt) ||
            (utcInstant(before.createdAt) === utcInstant(after.createdAt) && before.id <= after.id)) throw new Error("Invalid sheet order");
        }
        return page;
      });
    },
    get: (scope: SheetScope, id: number, signal: AbortSignal) => {
      if (!sheetId.safeParse(id).success) return Promise.reject(new SheetFailure("INVALID_ID", "La hoja no está disponible.", "terminal"));
      return send(`service-sheets/${id}`, scope, signal, body => decodeSheet(body, scope, id));
    },
    history: (scope: SheetScope, current: ServiceSheet, versionId: number, signal: AbortSignal) => {
      const snapshot = decodeSheet(current, scope, current.id);
      if (!sheetId.safeParse(versionId).success || !snapshot.versionIds.includes(versionId))
        return Promise.reject(new SheetFailure("INVALID_ID", "La versión no está disponible.", "terminal"));
      return send(`service-sheets/${snapshot.id}/versions/${versionId}`, scope, signal, body => decodeHistoryVersion(body, snapshot, versionId));
    },
    prepareCorrection: (scope: SheetScope, current: ServiceSheet) => {
      const captured = { ...scope }, snapshot = decodeSheet(current, captured, current.id);
      if (captured.role !== "technician" || snapshot.currentVersion.status !== "approved") invalid("Solo el técnico autor puede corregir una hoja aprobada.");
      const key = crypto.randomUUID();
      return Object.freeze({ send: (signal: AbortSignal) => send(`service-sheets/${snapshot.id}/corrections`, captured, signal,
        body => decodeCorrection(body, captured, snapshot), "POST", { expectedVersion: snapshot.version }, key,
        (value, response) => { if (response.headers.get("Location") !== `/api/service-sheets/${value.id}/versions/${value.currentVersionId}`) throw new Error("Invalid correction location"); }) });
    },
    prepareSubmit: (scope: SheetScope, current: ServiceSheet) => {
      const captured = { ...scope }, snapshot = decodeSheet(current, captured, current.id);
      if (captured.role !== "technician" || snapshot.currentVersion.status !== "draft") invalid("Solo el técnico autor puede enviar un borrador.");
      const key = crypto.randomUUID();
      return Object.freeze({ send: (signal: AbortSignal) => send(`service-sheets/${snapshot.id}/submit`, captured, signal,
        body => decodeApproval(body, captured, snapshot), "POST", { expectedVersion: snapshot.version }, key,
        (_value, response) => { if (response.headers.has("Location")) throw new Error("Unexpected submission location"); }, 200) });
    },
    savedEvidence: async (scope: SheetScope, current: ServiceSheet, signal: AbortSignal) => {
      const snapshot = decodeSheet(current, scope, current.id);
      const result = await send(`service-sheets/${snapshot.id}/versions/${snapshot.currentVersionId}/evidence`, scope, signal,
        body => decodeSavedEvidence(body, snapshot));
      signal.throwIfAborted();
      if (result.revision !== snapshot.version) throw new SheetFailure("VERSION_CONFLICT", "La hoja cambió. Recarga y revisa antes de guardar evidencias.", "reload");
      return result;
    },
    prepareCreate: (scope: SheetScope) => {
      const captured = { ...scope }; const key = crypto.randomUUID();
      return { send: (signal: AbortSignal) => send(`jobs/${captured.jobId}/service-sheets`, captured, signal, body => {
        const value = decodeSheet(body, captured), draft = value.currentVersion;
        if (value.version !== 1 || draft.number !== 1 || draft.status !== "draft" || draft.description !== null || draft.hours !== null ||
          draft.serviceTypeId !== null || draft.answers.length || draft.materials.length || draft.photoFileIds.length || draft.signatureFileId !== null) throw new Error("Invalid draft receipt");
        return value;
      }, "POST", {}, key, (value, response) => {
        if (response.headers.get("Location") !== `/api/service-sheets/${value.id}`) throw new Error("Invalid draft location");
      }) };
    },
    updateBasics: (scope: SheetScope, current: ServiceSheet, description: string, hours: string, signal: AbortSignal) =>
      update(scope, current, signal, () => sheetBasics(description, hours)),
    updateDraft: (scope: SheetScope, current: ServiceSheet, description: string, hours: string, work: SheetWork, catalog: SheetCatalog | undefined, signal: AbortSignal) =>
      update(scope, current, signal, snapshot => ({ ...sheetBasics(description, hours), ...workPatch(snapshot.currentVersion, work, catalog) })),
    updateEvidence: (scope: SheetScope, current: ServiceSheet, evidence: SheetEvidence, signal: AbortSignal) =>
      update(scope, current, signal, snapshot => evidencePatch(snapshot, evidence)),
  };
}
