import { z } from "zod";
import { createHttpClient } from "../../lib/http/client";
import { AppError } from "../../lib/http/errors";
import { isStoredText, isUtcTimestamp } from "../../lib/http/response-data";

const id = z.int32().positive();
const amount = z.string().regex(/^\d{1,16}\.\d{2}$/);
const rate = z.string().regex(/^(?:0\.\d{4}|1\.0000)$/);
const timestamp = z.string().refine(isUtcTimestamp);
const line = z.object({
  kind: z.enum(["material", "labor"]),
  description: z.string().refine(value => isStoredText(value, 500)),
  quantity: z.string().regex(/^\d{1,15}\.\d{3}$/),
  unitPrice: amount,
});
const decision = z.object({
  actorId: id, decidedAt: timestamp, outcome: z.enum(["approve", "reject"]),
  reason: z.string().refine(value => isStoredText(value, 1000)).nullable(),
});
const budget = z.object({
  id, referenceJobId: id, clientId: id, jobId: id.nullable(),
  latestVersionId: id, approvedVersionId: id.nullable(), linkedVersionId: id.nullable(),
  versionIds: z.array(id).min(1),
}).refine(record => {
  const { jobId, referenceJobId, versionIds, latestVersionId, approvedVersionId, linkedVersionId } = record;
  return new Set(versionIds).size === versionIds.length && versionIds.includes(latestVersionId) &&
    (approvedVersionId === null || versionIds.includes(approvedVersionId)) &&
    (linkedVersionId === null ? jobId === null
      : jobId === referenceJobId && approvedVersionId !== null && versionIds.includes(linkedVersionId));
});
const version = z.object({
  id, budgetId: id, number: id, version: id, status: z.enum(["draft", "sent", "approved", "rejected"]),
  currency: z.literal("CLP"), lines: z.array(line.extend({ lineSubtotal: amount })).min(1).max(100),
  subtotal: amount, discountRate: rate, discountAmount: amount, netSubtotal: amount,
  vatRate: rate, vatAmount: amount, total: amount,
  sentAt: timestamp.nullable(), decision: decision.nullable(),
}).refine(record => {
  if (record.status === "draft" || record.status === "sent") {
    return record.decision === null && (record.sentAt !== null) === (record.status === "sent");
  }
  return record.sentAt !== null && (record.status === "approved"
    ? record.decision?.outcome === "approve"
    : record.decision?.outcome === "reject" && record.decision.reason !== null);
});

const receipt = z.object({ budget, version });
export type Budget = z.infer<typeof budget>;
export type BudgetVersion = z.infer<typeof version>;
export type BudgetDraft = { lines: z.infer<typeof line>[]; discountRate: string };
export type BudgetSnapshot = { budget: Budget; versions: BudgetVersion[] };

const problems = {
  VALIDATION_FAILED: [400, "Revisa las líneas, el descuento o el motivo indicado. Los datos no cumplen el formato o los límites permitidos."],
  SESSION_REQUIRED: [401, "Tu sesión venció. Inicia sesión para continuar."],
  FORBIDDEN: [403, "Tu perfil no tiene acceso a los presupuestos de obra."],
  REQUEST_ORIGIN_REJECTED: [403, "La solicitud no pudo verificarse. Recarga la página antes de intentarlo nuevamente."],
  NOT_FOUND: [404, "El registro solicitado no está disponible. Actualiza el presupuesto."],
  VERSION_CONFLICT: [409, "La versión cambió. Actualiza el presupuesto y revisa los datos antes de continuar."],
  BUDGET_ALREADY_EXISTS: [409, "La obra ya tiene un presupuesto. Actualízalo para consultarlo."],
  BUDGET_STATE_CONFLICT: [409, "El estado del presupuesto cambió. Actualízalo antes de continuar."],
  JOB_CLOSED: [409, "La obra está finalizada. Puedes consultar el presupuesto y sus versiones."],
} as const;

function translateError(body: unknown, status: number) {
  if (body && typeof body === "object" && "code" in body && typeof body.code === "string" &&
      Object.hasOwn(problems, body.code)) {
    const [expectedStatus, message] = problems[body.code as keyof typeof problems];
    if (status === expectedStatus) {
      const details = "details" in body && Array.isArray(body.details) ? body.details : [];
      const clientChanged = body.code === "VALIDATION_FAILED" && details.some((detail: unknown) =>
        detail !== null && typeof detail === "object" && "field" in detail && detail.field === "clientId" &&
        "code" in detail && detail.code === "OUT_OF_RANGE");
      return new AppError(body.code, "gestionar el presupuesto", clientChanged
        ? "El cliente del presupuesto debe coincidir con el de la obra. Vuelve a la ficha de la obra para comprobar el cliente."
        : message, status);
    }
  }
  if (status === 413) return new AppError("HTTP_413", "guardar el presupuesto",
    "El presupuesto supera el tamaño permitido. Reduce el texto de las líneas e inténtalo nuevamente.", status);
  if (status === 415) return new AppError("HTTP_415", "guardar el presupuesto",
    "El servidor rechazó el formato de la solicitud. Recarga la página antes de intentarlo nuevamente.", status);
}

type Write = { method: "POST" | "PUT"; body: object };
type Reference = { id: number; clientId: number };

async function request<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, action: string,
  validate: (value: T) => boolean, write?: Write, expected = 200) {
  const send = createHttpClient({ baseUrl: new URL("/api/", window.location.origin).href, translateError });
  try {
    return await send(path, {
      action, credentials: "same-origin", cache: "no-store", signal,
      ...(write && { method: write.method, body: JSON.stringify(write.body),
        headers: { "Content-Type": "application/json", "X-Omega-Request": "1" } }),
      decode: (body, status) => {
        if (status !== expected) throw new Error("Unexpected budget status");
        const value = schema.parse(body);
        if (!validate(value)) throw new Error("Unexpected budget record");
        return value;
      },
    }, { preserveClientErrors: true });
  } catch (error) {
    if (!signal.aborted && error instanceof AppError && error.status === 401) {
      window.dispatchEvent(new Event("omega:session-required"));
    }
    throw error;
  }
}

const matchesJob = (value: Budget, job: Reference) => value.referenceJobId === job.id && value.clientId === job.clientId;
const versionPath = (entry: BudgetVersion) => `budgets/${entry.budgetId}/versions/${entry.id}`;
const sameVersion = (saved: BudgetVersion, before: BudgetVersion) =>
  saved.id === before.id && saved.budgetId === before.budgetId && saved.number === before.number &&
  saved.version === before.version + 1;
const post = (body: object): Write => ({ method: "POST", body });

function readVersion(record: Budget, versionId: number, signal: AbortSignal) {
  return request(`budgets/${record.id}/versions/${versionId}`, version, signal, "cargar la versión del presupuesto",
    value => value.budgetId === record.id && value.id === versionId &&
      ((versionId !== record.approvedVersionId && versionId !== record.linkedVersionId) || value.status === "approved"));
}

async function readSnapshot(record: Budget, signal: AbortSignal): Promise<BudgetSnapshot> {
  const ids = new Set([record.latestVersionId, record.approvedVersionId, record.linkedVersionId].filter(id => id !== null));
  const versions = await Promise.all([...ids].map(id => readVersion(record, id, signal)));
  return { budget: record, versions: versions.sort((left, right) => right.number - left.number) };
}

export const budgetsApi = {
  async find(job: Reference, signal: AbortSignal): Promise<BudgetSnapshot | null> {
    let record;
    try {
      record = await request(`budgets?jobId=${job.id}`, budget, signal, "cargar el presupuesto", value => matchesJob(value, job));
    } catch (error) {
      if (error instanceof AppError && error.code === "NOT_FOUND") return null;
      throw error;
    }
    return readSnapshot(record, signal);
  },
  readSnapshot,
  readVersion,
  create(job: Reference, draft: BudgetDraft, signal: AbortSignal) {
    return request("budgets", receipt, signal, "crear el presupuesto", value =>
      matchesJob(value.budget, job) && value.budget.id === value.version.budgetId &&
      value.budget.latestVersionId === value.version.id && value.version.status === "draft",
    post({ jobId: job.id, clientId: job.clientId, ...draft }), 201);
  },
  next(record: Budget, base: BudgetVersion, draft: BudgetDraft, signal: AbortSignal) {
    return request(`budgets/${record.id}/versions`, receipt, signal, "crear una versión", value =>
      value.budget.id === record.id && value.budget.referenceJobId === record.referenceJobId &&
      value.budget.clientId === record.clientId && value.version.budgetId === record.id &&
      value.budget.latestVersionId === value.version.id && value.version.status === "draft",
    post({ baseVersionId: base.id, ...draft }), 201);
  },
  save(entry: BudgetVersion, draft: BudgetDraft, signal: AbortSignal) {
    return request(versionPath(entry), version, signal, "guardar el borrador",
      value => sameVersion(value, entry) && value.status === "draft",
      { method: "PUT", body: { version: entry.version, ...draft } });
  },
  send(entry: BudgetVersion, signal: AbortSignal) {
    return request(`${versionPath(entry)}/send`, version, signal, "marcar la versión como enviada",
      value => sameVersion(value, entry) && value.status === "sent", post({ version: entry.version }));
  },
  decide(entry: BudgetVersion, outcome: "approve" | "reject", reason: string | undefined, signal: AbortSignal) {
    return request(`${versionPath(entry)}/decision`, version, signal, "registrar la decisión",
      value => sameVersion(value, entry) && value.decision?.outcome === outcome,
      post({ version: entry.version, decision: outcome, ...(reason && { reason }) }));
  },
  link(record: Budget, entry: BudgetVersion, signal: AbortSignal) {
    return request(`${versionPath(entry)}/link`, budget, signal, "vincular la versión",
      value => value.id === record.id && value.referenceJobId === record.referenceJobId &&
        value.clientId === record.clientId && value.jobId === record.referenceJobId && value.linkedVersionId === entry.id,
      post({ version: entry.version }));
  },
};
