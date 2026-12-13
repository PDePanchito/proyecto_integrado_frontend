import { z } from "zod";
import { createHttpClient } from "../../lib/http/client";
import { AppError, responseError } from "../../lib/http/errors";
import { isUtcTimestamp } from "../../lib/http/response-data";
import { isInt32 } from "../jobs/job-validation";

const total = z.string().regex(/^-?\d+\.\d{5}$/);
const quantity = z.string().regex(/^-?\d+\.\d{3}$/);
const amount = z.string().regex(/^\d+\.\d{2}$/);
const key = z.string().min(1).max(128);
const unavailable = z.strictObject({ status: z.literal("unavailable"), reason: z.literal("NOT_INTEGRATED"), amount: z.null() });
const budget = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("available"), budgetKey: key, versionKey: key, amount }),
  unavailable,
]);
const materials = z.strictObject({
  amount: total,
  movementCount: z.int().nonnegative(),
  items: z.array(z.strictObject({
    itemId: z.int32().positive(), unit: z.string(),
    delivered: z.strictObject({ quantity, amount: total }),
    returned: z.strictObject({ quantity, amount: total }),
    reversedDeliveries: z.strictObject({ quantityDelta: quantity, amountDelta: total }),
    reversedReturns: z.strictObject({ quantityDelta: quantity, amountDelta: total }),
    netQuantity: quantity, netAmount: total,
  })),
});
const labor = z.strictObject({
  hours: quantity, amount: total,
  contributions: z.array(z.strictObject({
    sheetKey: key, versionKey: key, approvedAt: z.iso.datetime({ offset: true }), hours: quantity,
    rateId: z.int32().positive(), hourlyRate: amount, amount: total,
  })),
});
const closure = z.strictObject({
  closedAt: z.string().refine(isUtcTimestamp),
  closedBy: z.strictObject({ id: z.int32().positive(), displayName: z.string() }),
  snapshot: z.strictObject({
    schemaVersion: z.literal(1), materials, labor, budget, realCost: total,
    sheetFacts: z.strictObject({
      approvedSignedCount: z.int().nonnegative(), pendingCount: z.int().nonnegative(), observedCount: z.int().nonnegative(),
    }),
  }),
});
const closeReceipt = closure.extend({ jobId: z.int32().positive(), status: z.literal("finalizada") });
const currentCosts = z.strictObject({
  jobId: z.int32().positive(), status: z.enum(["en_proceso", "finalizada"]), currency: z.literal("CLP"),
  materials: materials.extend({ status: z.literal("available") }),
  labor: z.discriminatedUnion("status", [
    labor.extend({ status: z.literal("available") }),
    unavailable.extend({ reason: z.enum(["NOT_INTEGRATED", "LABOR_RATE_NOT_CONFIGURED"]), hours: z.null(), contributions: z.null() }),
  ]),
  budget,
  realCost: z.discriminatedUnion("partial", [
    z.strictObject({ amount: total, partial: z.literal(false), knownAmount: total }),
    z.strictObject({ amount: z.null(), partial: z.literal(true), knownAmount: total }),
  ]),
  estimatedMargin: z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("available"), amount: total }),
    z.strictObject({ status: z.literal("unavailable"), amount: z.null() }),
  ]),
  collected: z.discriminatedUnion("status", [z.strictObject({ status: z.literal("available"), amount }), unavailable]),
  closure: closure.nullable(),
});
export type JobCosts = z.infer<typeof currentCosts>;

const conditionMessages = {
  SHEET_FACTS_UNAVAILABLE: "No se puede verificar el estado de las hojas de servicio.",
  NO_APPROVED_SIGNED_SHEET: "Debe existir al menos una hoja aprobada y firmada.",
  PENDING_SHEETS: "Hay hojas de servicio pendientes.",
  OBSERVED_SHEETS: "Hay hojas de servicio observadas.",
  LABOR_UNAVAILABLE: "No se puede calcular el costo de mano de obra.",
  NON_POSITIVE_LABOR_COST: "El costo de mano de obra debe ser mayor que cero.",
  NON_POSITIVE_MATERIAL_COST: "El costo de materiales debe ser mayor que cero.",
  PENDING_INVENTORY_REVERSALS: "Hay solicitudes de reversa de inventario pendientes.",
};

export class JobCloseConditions extends AppError {
  constructor(readonly reasons: string[]) {
    super("JOB_CLOSE_CONDITIONS", "cerrar la obra", "La obra aún no cumple las condiciones de cierre.", 409);
  }
}

function translateError(body: unknown, status: number) {
  if (status !== 409 || !body || typeof body !== "object" || !("code" in body)) return;
  if (body.code === "JOB_ALREADY_CLOSED") {
    return new AppError(body.code, "cerrar la obra", "La obra ya estaba finalizada.", status);
  }
  if (body.code === "JOB_CLOSE_CONDITIONS" && "conditions" in body && Array.isArray(body.conditions)) {
    const reasons = body.conditions.flatMap((code: unknown) =>
      typeof code === "string" && Object.hasOwn(conditionMessages, code) ? [conditionMessages[code as keyof typeof conditionMessages]] : []);
    return new JobCloseConditions([...new Set(reasons)]);
  }
}

export type CostReportFormat = "xlsx" | "pdf";

const reportMimeTypes: Record<CostReportFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

function parseAttachmentFilename(disposition: string | null, fallback: string) {
  const match = disposition?.match(/filename="([^"]+)"/i);
  const candidate = match?.[1]?.trim().replace(/[^A-Za-z0-9._-]+/g, "-");
  return candidate || fallback;
}

export function createJobCostsApi() {
  async function send<T extends { jobId: number }>(id: number, operation: "costs" | "close", signal: AbortSignal, schema: z.ZodType<T>) {
    signal.throwIfAborted();
    if (!isInt32(id)) throw new AppError("INVALID_JOB_ID", "consultar la obra", "La obra no está disponible.");
    const request = createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href, translateError });
    const closing = operation === "close";
    try {
      return await request(`jobs/${id}/${operation}`, {
        action: closing ? "cerrar la obra" : "cargar los costos de la obra",
        method: closing ? "POST" : "GET", credentials: "same-origin", cache: "no-store", signal,
        ...(closing && { headers: { "Content-Type": "application/json", "X-Omega-Request": "1" }, body: "{}" }),
        decode: (body, status) => {
          if (status !== 200) throw new Error("Unexpected costing status");
          const record = schema.parse(body);
          if (record.jobId !== id) throw new Error("Unexpected costing job");
          return record;
        },
      }, { preserveClientErrors: true });
    } catch (error) {
      if (!signal.aborted && error instanceof AppError && error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
      throw error;
    }
  }

  async function exportReport(id: number, format: CostReportFormat, signal: AbortSignal): Promise<{ blob: Blob; filename: string }> {
    signal.throwIfAborted();
    const action = format === "xlsx" ? "exportar el reporte en Excel" : "exportar el reporte en PDF";
    if (!isInt32(id)) throw new AppError("INVALID_JOB_ID", action, "La obra no está disponible.");
    const url = new URL(`jobs/${id}/costs/export?format=${format}`, new URL("/api/", window.location.origin));
    const deadline = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      deadline.abort();
    }, 30_000);
    const combined = AbortSignal.any([signal, deadline.signal]);
    try {
      const response = await fetch(url, {
        method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal: combined,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        signal.throwIfAborted();
        throw responseError(response, action);
      }
      const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (response.status !== 200 || contentType !== reportMimeTypes[format]) {
        await response.body?.cancel().catch(() => undefined);
        signal.throwIfAborted();
        throw new AppError("INVALID_RESPONSE", action, {
          reason: "el archivo devuelto por el servidor no corresponde al formato esperado",
          recovery: "Actualiza los costos e inténtalo nuevamente.",
        });
      }
      const blob = await response.blob();
      signal.throwIfAborted();
      if (blob.size === 0) {
        throw new AppError("INVALID_RESPONSE", action, {
          reason: "el archivo descargado llegó vacío",
          recovery: "Actualiza los costos e inténtalo nuevamente.",
        });
      }
      const filename = parseAttachmentFilename(response.headers.get("content-disposition"), `costos-${id}.${format}`);
      return { blob, filename };
    } catch (error) {
      if (signal.aborted) throw signal.reason ?? new DOMException("Request cancelled", "AbortError");
      if (!signal.aborted && error instanceof AppError && error.status === 401) {
        window.dispatchEvent(new Event("omega:session-required"));
      }
      if (error instanceof AppError) throw error;
      if (timedOut) {
        throw new AppError("TIMEOUT", action, {
          reason: "el servidor tardó demasiado en generar el reporte",
          recovery: "Vuelve a intentarlo en unos segundos.",
        });
      }
      throw new AppError("NETWORK", action, {
        reason: "no se pudo establecer conexión con el servidor",
        recovery: "Revisa tu conexión e inténtalo nuevamente.",
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get: (id: number, signal: AbortSignal) => send(id, "costs", signal, currentCosts),
    close: (id: number, signal: AbortSignal) => send(id, "close", signal, closeReceipt),
    exportReport,
  };
}
