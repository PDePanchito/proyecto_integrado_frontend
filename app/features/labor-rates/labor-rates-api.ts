import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";
import { captureFields, decodePageProjection, isUtcTimestamp, utcInstant } from "../../lib/http/response-data";
import { isInt32, isRecord, maxInt32 } from "../jobs/job-validation";

export const laborRatesPageSize = 20;
const path = "costing/labor-rates";
const action = "gestionar las tarifas de mano de obra";

export type LaborRateInput = { hourlyRate: string; reason: string };
export type LaborRate = LaborRateInput & { id: number; effectiveFrom: string; createdBy: number; createdAt: string };

function normalizeRate(value: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value) || !/[1-9]/.test(value)) return undefined;
  const [integer, fraction = ""] = value.split(".");
  const whole = integer.replace(/^0+(?=\d)/, "");
  if (whole.length <= 16) return `${whole}.${fraction.padEnd(2, "0")}`;
}

function validReason(value: string) {
  const length = value.trim().length;
  return length > 0 && length <= 1000 && [...value].every(character => {
    const code = character.charCodeAt(0);
    return code >= 32 && code !== 127;
  });
}

export function laborRateErrors({ hourlyRate, reason }: LaborRateInput) {
  return {
    hourlyRate: normalizeRate(hourlyRate) === undefined
      ? "Ingresa un monto mayor que cero con hasta 16 dígitos enteros y 2 decimales." : undefined,
    reason: validReason(reason) ? undefined : "Ingresa un motivo de 1 a 1000 caracteres, en una sola línea.",
  };
}

function decodeRate(value: unknown): LaborRate {
  const { id, hourlyRate, effectiveFrom, createdBy, createdAt, reason } = captureFields(value,
    ["id", "hourlyRate", "effectiveFrom", "createdBy", "createdAt", "reason"]);
  if (!isInt32(id) || !isInt32(createdBy) ||
      typeof hourlyRate !== "string" || normalizeRate(hourlyRate) !== hourlyRate ||
      typeof reason !== "string" || !validReason(reason) || reason !== reason.trim() ||
      !isUtcTimestamp(effectiveFrom) || !isUtcTimestamp(createdAt) || utcInstant(effectiveFrom) < utcInstant(createdAt)) {
    throw new Error("Invalid labor rate");
  }
  return { id, hourlyRate, effectiveFrom, createdBy, createdAt, reason };
}

const errors: Record<string, [number, string]> = {
  VALIDATION_FAILED: [400, "Revisa los campos enviados."],
  BAD_REQUEST: [400, "La solicitud no tiene un formato válido."],
  SESSION_REQUIRED: [401, "Inicia sesión nuevamente."],
  FORBIDDEN: [403, "No tienes permiso para realizar esta acción."],
  REQUEST_ORIGIN_REJECTED: [403, "No se pudo verificar el origen de la solicitud."],
  NOT_FOUND: [404, "No se encontró la obra o el recurso solicitado."],
  LABOR_RATE_EFFECTIVE_FROM_CONFLICT: [409, "Ya existe una tarifa con esa vigencia."],
  PAYLOAD_TOO_LARGE: [413, "La solicitud supera el tamaño permitido."],
  UNSUPPORTED_MEDIA_TYPE: [415, "Envía la solicitud en formato JSON."],
  INTERNAL_ERROR: [500, "No se pudo completar la operación. Intenta nuevamente."],
};

function translateError(body: unknown, status: number) {
  if (!isRecord(body) || typeof body.code !== "string" || !Object.hasOwn(errors, body.code)) return;
  const [expected, message] = errors[body.code];
  if (expected === status) return new AppError(body.code, action, message, status);
}

export function createLaborRatesApi(options: { fetcher?: typeof fetch; timeoutMs?: number } = {}) {
  async function send<T>(endpoint: string, signal: AbortSignal, decode: (value: unknown) => T, input?: LaborRateInput) {
    const request = createHttpClient({ ...options, baseUrl: new URL("/api/", window.location.origin).href, translateError });
    try {
      return await request(endpoint, {
        action, signal, credentials: "same-origin", cache: "no-store", method: input ? "POST" : "GET",
        ...(input && { headers: { "Content-Type": "application/json", "X-Omega-Request": "1" }, body: JSON.stringify(input) }),
        decode: (value, status) => {
          if (status !== (input ? 201 : 200)) throw new Error("Invalid labor rate response status");
          return decode(value);
        },
      }, { preserveClientErrors: true });
    } catch (error) {
      if (error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
      throw error;
    }
  }

  return {
    list(offset: number, signal: AbortSignal) {
      const limit = laborRatesPageSize;
      return send(`${path}?limit=${limit}&offset=${offset}`, signal, value => {
        const page = decodePageProjection(value, { limit, offset }, maxInt32, decodeRate);
        if (page.items.some((rate, index, items) => index > 0 &&
            utcInstant(items[index - 1].effectiveFrom) <= utcInstant(rate.effectiveFrom))) throw new Error("Invalid rate order");
        return page;
      });
    },
    create({ hourlyRate, reason }: LaborRateInput, signal: AbortSignal) {
      const input = { hourlyRate, reason: reason.trim() };
      return send(path, signal, value => {
        const rate = decodeRate(value);
        if (rate.hourlyRate !== normalizeRate(hourlyRate) || rate.reason !== input.reason ||
            utcInstant(rate.effectiveFrom) !== utcInstant(rate.createdAt)) throw new Error("Unexpected rate created");
        return rate;
      }, input);
    },
  };
}
