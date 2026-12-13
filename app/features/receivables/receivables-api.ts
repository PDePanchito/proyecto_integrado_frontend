import { z } from "zod";
import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import { decodePageProjection, isUtcTimestamp } from "../../lib/http/response-data";
import { translateSessionError } from "../auth/session-errors";
import { isBusinessDate, isInt32, isRecord, maxInt32, normalizeIdempotencyKey } from "../jobs/job-validation";
import type { NewReceivable } from "./document-entry";
import { normalizePositiveClp } from "./payment-amount";
import type { PaymentSubmission } from "./payment-entry";

const id = z.int32().positive();
const date = z.string().refine(isBusinessDate);
const canonicalClp = z.string().regex(/^(?:0|[1-9]\d{0,15})\.\d{2}$/);
const positiveClp = canonicalClp.refine(value => value !== "0.00");
const storedText = z.string().min(1).max(200).refine(value => value === value.trim());
const status = z.enum(["pending", "overdue", "paid"]);

const documentFields = {
  id,
  documentNumber: storedText,
  currency: z.literal("CLP"),
  amount: positiveClp,
  paidAmount: canonicalClp,
  balance: canonicalClp,
  paymentCount: z.int32().nonnegative(),
  dueOn: date,
  status,
};

function hasConsistentBalance(document: z.infer<z.ZodObject<typeof documentFields>>) {
  return (document.balance === "0.00") === (document.status === "paid") &&
  (document.paidAmount === "0.00") === (document.paymentCount === 0) &&
  cents(document.amount) === cents(document.paidAmount) + cents(document.balance);
}

const documentSchema = z.strictObject({
  ...documentFields,
  clientId: id,
  clientName: z.string().min(1),
  jobId: id.nullable(),
  jobName: z.string().min(1).nullable(),
}).refine(document => (document.jobId === null) === (document.jobName === null) && hasConsistentBalance(document));
const payableSchema = z.strictObject({
  ...documentFields,
  supplierId: id,
  supplierName: z.string().min(1),
}).refine(hasConsistentBalance);

const paymentSchema = z.strictObject({
  id,
  documentId: id,
  paidOn: date,
  amount: positiveClp,
  reference: storedText,
  registeredAt: z.string().refine(isUtcTimestamp),
  registeredBy: z.strictObject({ id, username: z.string().min(1), displayName: z.string().min(1) }),
});
const paymentReceiptSchema = z.strictObject({ payment: paymentSchema, balance: canonicalClp });

export type ReceivableDto = z.infer<typeof documentSchema>;
export type PayableDto = z.infer<typeof payableSchema>;
export type NewPayable = Omit<NewReceivable, "clientId" | "jobId"> & { supplierId: string };
export type ReceivablePaymentDto = z.infer<typeof paymentSchema>;

type PageOptions = { limit?: number; offset?: number; signal?: AbortSignal };
type ListOptions = PageOptions & { status?: ReceivableDto["status"] };
type WriteRequest = { payload: object; key: string };

const failures: Record<string, [number, string]> = {
  NOT_FOUND: [404, "El registro solicitado ya no está disponible. Actualiza los datos y revisa tu selección."],
  DOCUMENT_NUMBER_DUPLICATE: [409, "Ya existe un documento con este número para el cliente seleccionado. Revisa el documento existente."],
  CLIENT_INACTIVE: [409, "El cliente ya no está activo. Actualiza la lista y selecciona un cliente activo."],
  SUPPLIER_INACTIVE: [409, "El proveedor ya no está activo. Actualiza la lista y selecciona un proveedor activo."],
  JOB_CLIENT_MISMATCH: [409, "La obra ya no pertenece al cliente seleccionado. Actualiza la lista de obras y revisa tu selección."],
  PAYMENT_EXCEEDS_BALANCE: [409, "El monto supera el saldo pendiente. Actualiza el documento y revisa el monto del abono."],
  IDEMPOTENCY_KEY_REUSED: [409, "La clave de envío corresponde a otra operación. Revisa el historial antes de volver a registrar."],
};
const fieldFeedback = {
  supplierId: "Selecciona un proveedor activo.",
  clientId: "Selecciona un cliente activo.",
  jobId: "Selecciona una obra del cliente o quita la asociación.",
  documentNumber: "Revisa el número del documento. Ingresa hasta 200 caracteres.",
  amount: "Ingresa un monto mayor que cero con hasta dos decimales.",
  dueOn: "Ingresa una fecha de vencimiento válida.",
  paidOn: "Ingresa una fecha del abono válida.",
  reference: "Revisa la referencia del abono. Ingresa hasta 200 caracteres.",
};
type FieldErrors = Partial<Record<keyof typeof fieldFeedback, string>>;

export class ReceivablesValidationError extends AppError {
  constructor(readonly fields: FieldErrors) {
    super("VALIDATION_FAILED", "gestionar los cobros", "Revisa los datos del formulario y vuelve a intentar.", 400);
  }
}

function translateError(body: unknown, status: number, payables: boolean) {
  const sessionError = translateSessionError(body, status);
  if (sessionError) return sessionError;
  if (!isRecord(body) || typeof body.code !== "string") return;
  if (status === 400 && body.code === "VALIDATION_FAILED") {
    const fields: FieldErrors = {};
    const details: unknown[] = Array.isArray(body.details) ? body.details : [];
    for (const detail of details) {
      if (!isRecord(detail) || typeof detail.field !== "string" || !Object.hasOwn(fieldFeedback, detail.field)) continue;
      const field = detail.field as keyof typeof fieldFeedback;
      fields[field] = payables && field === "paidOn" ? "Ingresa una fecha del pago válida."
        : payables && field === "reference" ? "Revisa la referencia del pago. Ingresa hasta 200 caracteres."
        : fieldFeedback[field];
    }
    return new ReceivablesValidationError(fields);
  }
  if (!Object.hasOwn(failures, body.code)) return;
  const [expectedStatus, message] = failures[body.code];
  if (payables && status === 409 && body.code === "DOCUMENT_NUMBER_DUPLICATE") {
    return new AppError(body.code, "gestionar los pagos", "Ya existe una factura con este número para el proveedor seleccionado.", status);
  }
  if (payables && status === 409 && body.code === "PAYMENT_EXCEEDS_BALANCE") {
    return new AppError(body.code, "gestionar los pagos", "El monto supera el saldo pendiente. Actualiza la factura y revisa el monto del pago.", status);
  }
  if (status === expectedStatus) return new AppError(body.code, payables ? "gestionar los pagos" : "gestionar los cobros", message, status);
}

export function explainReceivablesApiError(error: unknown, payable = false): string {
  if (error instanceof AppError) {
    if (error.status === 401) return "Tu sesión terminó. Inicia sesión de nuevo para continuar.";
    return error.message;
  }
  return payable ? "Ocurrió un problema al gestionar los pagos. Actualiza los datos y vuelve a intentar."
    : "Ocurrió un problema al gestionar los cobros. Actualiza los datos y vuelve a intentar.";
}

export function isUncertainReceivablesWrite(error: unknown, replaying = false): boolean {
  if (!(error instanceof AppError)) return true;
  if (error.code === "INVALID_INPUT") return false;
  if (error instanceof ReceivablesValidationError) return false;
  // The Worker can return this error before forwarding a replay to the receipt lookup.
  if (error.status === 404 && error.code === "NOT_FOUND") return replaying;
  if (Object.hasOwn(failures, error.code)) return error.status !== failures[error.code][0];
  // Authentication and authorization run before receipt lookup, so a denied replay leaves the original write unknown.
  if (error.status === 401) return replaying;
  if (error.status === 403 && (error.code === "FORBIDDEN" || error.code === "REQUEST_ORIGIN_REJECTED")) return replaying;
  // Generic HTTP failures cannot confirm the outcome of a write.
  return true;
}

function invalidInput(message: string): never {
  throw new AppError("INVALID_INPUT", "gestionar los cobros", message);
}

function cents(amount: string): bigint {
  return BigInt(amount.replace(".", ""));
}

function selectedId(raw: string): number {
  return /^[1-9]\d*$/.test(raw) ? Number(raw) : NaN;
}

function documentPath(documentId: number, resource: Resource): string {
  if (!isInt32(documentId)) invalidInput("El documento no está disponible. Actualiza la lista y revisa tu selección.");
  return `${resource}/${documentId}`;
}

function pageQuery(limit: number, offset: number, payable: boolean) {
  if (!isInt32(limit) || limit > 100 || !isInt32(offset, 0)) invalidInput(payable ? "La página solicitada no es válida. Vuelve a la lista de facturas." : "La página solicitada no es válida. Vuelve a la lista de cobros.");
  return new URLSearchParams({ limit: String(limit), offset: String(offset) });
}

function paymentFor(body: unknown, documentId: number) {
  const payment = paymentSchema.parse(body);
  if (payment.documentId !== documentId) throw new Error("Unexpected payment document");
  return payment;
}

type Resource = "receivables" | "payables";

async function requestDocument<T>(resource: Resource, path: string, action: string, decode: (body: unknown) => T, options: {
  signal?: AbortSignal;
  write?: WriteRequest;
} = {}): Promise<T> {
  const { signal, write } = options;
  signal?.throwIfAborted();
  const request = createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href,
    translateError: (body, status) => translateError(body, status, resource === "payables"),
  });
  try {
    const result = await request(path, {
      action,
      method: write ? "POST" : "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal,
      ...(write && {
        headers: { "Content-Type": "application/json", "X-Omega-Request": "1", "Idempotency-Key": write.key },
        body: JSON.stringify(write.payload),
      }),
      decode: (body, status) => {
        if (status !== (write ? 201 : 200)) throw new Error("Unexpected document HTTP status");
        return decode(body);
      },
    }, { preserveClientErrors: true });
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    if ((!signal?.aborted || isTimeoutError(signal.reason)) && error instanceof AppError && error.status === 401) {
      window.dispatchEvent(new Event("omega:session-required"));
    }
    throw error;
  }
}

export const { list: listReceivables, get: getReceivable, history: listReceivablePayments } =
  documentReads("receivables", documentSchema);
export const { list: listPayables, get: getPayable, history: listPayablePayments } =
  documentReads("payables", payableSchema);

function documentReads<T extends { id: number; status: ReceivableDto["status"] }>(resource: Resource, schema: z.ZodType<T>) {
  const payable = resource === "payables";
  return {
    async list({ status: filter, limit = 20, offset = 0, signal }: ListOptions = {}) {
      const query = pageQuery(limit, offset, payable);
      if (filter !== undefined) {
        if (!status.safeParse(filter).success) invalidInput(payable ? "Selecciona un estado de factura válido." : "Selecciona un estado de cobro válido.");
        query.set("status", filter);
      }
      return requestDocument(resource, `${resource}?${query}`, payable ? "cargar las facturas por pagar" : "cargar los documentos de cobro", body =>
        decodePageProjection(body, { limit, offset }, maxInt32, item => {
          const document = schema.parse(item);
          if (filter && document.status !== filter) throw new Error("Unexpected document status");
          return document;
        }), { signal });
    },
    async get(documentId: number, signal?: AbortSignal) {
      return requestDocument(resource, documentPath(documentId, resource), payable ? "cargar la factura" : "cargar el documento de cobro", body => {
        const document = schema.parse(body);
        if (document.id !== documentId) throw new Error("Unexpected document ID");
        return document;
      }, { signal });
    },
    async history(documentId: number, { limit = 20, offset = 0, signal }: PageOptions = {}) {
      return requestDocument(resource, `${documentPath(documentId, resource)}/payments?${pageQuery(limit, offset, payable)}`,
        payable ? "cargar el historial de pagos" : "cargar el historial de abonos", body =>
          decodePageProjection(body, { limit, offset }, maxInt32, item => paymentFor(item, documentId)), { signal });
    },
  };
}

export async function createReceivable(input: NewReceivable, idempotencyKey: string, signal?: AbortSignal) {
  const clientId = selectedId(input.clientId);
  const jobId = input.jobId === undefined ? undefined : selectedId(input.jobId);
  const documentNumber = input.documentNumber.trim();
  const amount = normalizePositiveClp(input.amount);
  const dueOn = input.dueOn;
  const { value: key } = normalizeIdempotencyKey(idempotencyKey);
  if (!key || !isInt32(clientId) || (jobId !== undefined && !isInt32(jobId)) ||
      !storedText.safeParse(documentNumber).success || !amount || !isBusinessDate(dueOn)) {
    invalidInput("Revisa el cliente, la obra, el número, el monto y la fecha antes de registrar el documento.");
  }
  const payload = { clientId, ...(jobId !== undefined && { jobId }), documentNumber, amount, dueOn };
  return requestDocument("receivables", "receivables", "registrar el documento de cobro", body => {
    const document = documentSchema.parse(body);
    if (document.clientId !== clientId || document.jobId !== (jobId ?? null) || document.documentNumber !== documentNumber ||
        document.amount !== amount || document.dueOn !== dueOn || document.balance !== amount) {
      throw new Error("Unexpected receivable receipt");
    }
    return document;
  }, { signal, write: { payload, key } });
}

export async function createPayable(input: NewPayable, idempotencyKey: string, signal?: AbortSignal) {
  const supplierId = selectedId(input.supplierId);
  const documentNumber = input.documentNumber.trim();
  const amount = normalizePositiveClp(input.amount);
  const dueOn = input.dueOn;
  const { value: key } = normalizeIdempotencyKey(idempotencyKey);
  if (!key || !isInt32(supplierId) || !storedText.safeParse(documentNumber).success || !amount || !isBusinessDate(dueOn)) {
    invalidInput("Revisa el proveedor, el número de factura, el monto y la fecha de vencimiento.");
  }
  const payload = { supplierId, documentNumber, amount, dueOn };
  return requestDocument("payables", "payables", "registrar la factura por pagar", body => {
    const document = payableSchema.parse(body);
    if (document.supplierId !== supplierId || document.documentNumber !== documentNumber ||
        document.amount !== amount || document.dueOn !== dueOn || document.balance !== amount) {
      throw new Error("Unexpected payable receipt");
    }
    return document;
  }, { signal, write: { payload, key } });
}

export const postPayablePayment = (input: PaymentSubmission, signal?: AbortSignal) => postPayment(input, "payables", signal);
export const postReceivablePayment = (input: PaymentSubmission, signal?: AbortSignal) => postPayment(input, "receivables", signal);

async function postPayment(input: PaymentSubmission, resource: Resource, signal?: AbortSignal) {
  const documentId = selectedId(input.documentId);
  const paidOn = input.date;
  const amount = normalizePositiveClp(input.amount);
  const reference = input.reference.trim();
  const { value: key } = normalizeIdempotencyKey(input.idempotencyKey);
  if (!key || !isBusinessDate(paidOn) || !amount || !storedText.safeParse(reference).success) {
    invalidInput(resource === "payables"
      ? "Revisa la fecha, el monto y la referencia antes de registrar el pago."
      : "Revisa la fecha, el monto y la referencia antes de registrar el abono.");
  }
  const payload = { paidOn, amount, reference };
  return requestDocument(resource, `${documentPath(documentId, resource)}/payments`,
    resource === "payables" ? "registrar el pago" : "registrar el abono", body => {
    const receipt = paymentReceiptSchema.parse(body);
    const { payment } = receipt;
    if (payment.documentId !== documentId || payment.paidOn !== paidOn || payment.amount !== amount || payment.reference !== reference) {
      throw new Error("Unexpected payment receipt");
    }
    return receipt;
  }, { signal, write: { payload, key } });
}
