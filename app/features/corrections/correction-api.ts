import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";
import { translateSessionError } from "../auth/session-errors";

const action = "gestionar la corrección";
const transport = { credentials: "same-origin", cache: "no-store" } as const;
const failures: Record<string, [number, string]> = {
  BAD_REQUEST: [400, "Revisa el formato de la solicitud y vuelve a enviarla."],
  NOT_FOUND: [404, "El registro ya no está disponible. Actualiza la lista y revisa tu selección."],
  REVERSAL_NOT_ALLOWED: [409, "No se puede revertir este movimiento con los saldos actuales. Revisa el historial."],
  ALREADY_DECIDED: [409, "Este registro ya fue resuelto. Actualiza el historial para ver el resultado."],
  VERSION_CONFLICT: [409, "El saldo cambió desde el conteo. Actualiza los datos y revisa la solicitud."],
  IDEMPOTENCY_KEY_REUSED: [409, "La clave de envío ya corresponde a otra operación. Verifica el historial antes de volver a enviar."],
  REVERSAL_PENDING: [409, "Este movimiento ya tiene una solicitud de reversa pendiente."],
  COUNT_PENDING: [409, "Este artículo ya tiene un conteo pendiente en esta bodega."],
  INSUFFICIENT_STOCK: [409, "No hay stock suficiente en esta bodega. Actualiza el saldo y revisa la cantidad."],
  EXCESS_RETURN: [409, "La devolución supera lo entregado a esta obra. Revisa la cantidad."],
  PAYLOAD_TOO_LARGE: [413, "La solicitud es demasiado grande. Reduce la cantidad de datos y vuelve a enviarla."],
  UNSUPPORTED_MEDIA_TYPE: [415, "Omega no pudo leer el formato de la solicitud."],
};

export class CorrectionFailure extends AppError {
  constructor(code: string, status: number, message: string, readonly fields: Record<string, string> = {}) {
    super(code, action, message, status);
  }
}

export function isCorrectionOutcomeUnknown(error: unknown, alreadyUncertain = false) {
  if (!(error instanceof AppError) || error.status === undefined) return true;
  return error.status >= 500 || error.status === 408 || error.status === 429 ||
    (alreadyUncertain && !(error instanceof CorrectionFailure));
}

function translate(body: unknown, status: number) {
  const session = translateSessionError(body, status);
  if (session) return session;
  if (!body || typeof body !== "object" || !("code" in body) || typeof body.code !== "string") return;
  const { code } = body;
  if (code === "VALIDATION_FAILED" && status === 400) {
    const details: unknown[] = "details" in body && Array.isArray(body.details) ? body.details : [];
    const fields: Record<string, string> = {};
    for (const detail of details) {
      if (!detail || typeof detail !== "object" || !("field" in detail) || !("code" in detail) || typeof detail.field !== "string" ||
          !/^(reason|action|warehouseId|itemId|countedQuantity|expectedVersion)$/.test(detail.field)) continue;
      if (detail.field === "reason") {
        fields.reason = detail.code === "REQUIRED" ? "Ingresa un motivo." : "Revisa el motivo. Usa hasta 1000 caracteres sin caracteres de control.";
      } else {
        fields[detail.field] = detail.code === "REQUIRED" ? "Completa este campo." : "Revisa el valor de este campo.";
      }
    }
    return new CorrectionFailure(code, status, "Revisa los campos indicados antes de guardar.", fields);
  }
  const known = Object.hasOwn(failures, code) ? failures[code] : undefined;
  if (known?.[0] === status) return new CorrectionFailure(code, status, known[1]);
}

type PostOptions<T> = { status?: 200 | 201; key?: string; validateResponse?: (decoded: T, response: Response) => void };

export function createCorrectionApi(options: { fetcher?: typeof fetch; timeoutMs?: number } = {}) {
  async function send<T>(path: string, signal: AbortSignal, decode: (body: unknown) => T, status: 200 | 201,
    post?: { body: string; key: string; validateResponse?: PostOptions<T>["validateResponse"] }) {
    signal.throwIfAborted();
    const request = createHttpClient({ ...options, baseUrl: new URL("/api/", window.location.origin).href, translateError: translate });
    try {
      const result = await request(path, {
        ...transport, signal, action, method: post ? "POST" : "GET",
        ...(post && { body: post.body, headers: {
          "Content-Type": "application/json", "X-Omega-Request": "1", "Idempotency-Key": post.key,
        } }),
        decode: (body, receivedStatus) => {
          if (receivedStatus !== status) throw new Error("Unexpected correction response status");
          return decode(body);
        },
      }, { preserveClientErrors: true, validateResponse: post?.validateResponse });
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (!signal.aborted && error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
      throw error;
    }
  }

  return {
    get: <T>(path: string, signal: AbortSignal, decode: (body: unknown) => T) => send(path, signal, decode, 200),
    preparePost<T>(path: string, payload: object, decode: (body: unknown) => T,
      { status = 201, key = crypto.randomUUID(), validateResponse }: PostOptions<T> = {}) {
      const body = JSON.stringify(payload);
      let pending: Promise<T> | undefined;
      let receipt: { value: T } | undefined;
      return {
        async send(signal: AbortSignal): Promise<T> {
          signal.throwIfAborted();
          if (receipt) return receipt.value;
          pending ??= send(path, signal, decode, status, { body, key, validateResponse }).then(value => {
            receipt = { value };
            return value;
          }).finally(() => { pending = undefined; });
          return pending;
        },
      };
    },
  };
}
