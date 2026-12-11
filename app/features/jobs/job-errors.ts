import { AppError, isTimeoutError } from "../../lib/http/errors";
import { isInt32, isRecord, type ValidationCode, type ValidationIssues } from "./job-validation";

export type JobOperation = "query" | "read" | "create" | "update";
export type JobRecovery =
  | "correct-input" | "sign-in" | "return-to-list" | "find-existing-job" | "refresh-closed-job"
  | "refresh-and-review" | "review-before-create" | "retry-same-create" | "retry" | "none" | "cancelled";
export type JobFeedback = { message: string; fields: Record<string, string>; recovery: JobRecovery };

const messages = {
  REQUIRED: "Completa este campo.",
  INVALID_TYPE: "Revisa el tipo de dato de este campo.",
  INVALID_FORMAT: "Revisa el formato de este campo.",
  OUT_OF_RANGE: "Revisa el largo o rango permitido.",
  DUPLICATE: "Esta cuenta ya está incluida en la asignación.",
  UNEXPECTED_PARAMETER: "La solicitud contiene campos no permitidos. Actualiza la página.",
};
const queryMessages: Record<string, Partial<Record<ValidationCode, string>>> = {
  "query.q": {
    REQUIRED: "Ingresa un término de búsqueda.",
    INVALID_TYPE: "El término de búsqueda debe ser texto.",
    INVALID_FORMAT: "Revisa el formato del término de búsqueda.",
    OUT_OF_RANGE: "El término de búsqueda debe tener entre 1 y 100 caracteres.",
  },
  "query.limit": {
    INVALID_TYPE: "El límite de resultados debe ser un número entero.",
    INVALID_FORMAT: "Usa solo dígitos en el límite de resultados.",
    OUT_OF_RANGE: "El límite de resultados debe estar entre 1 y 100.",
  },
  "query.offset": {
    INVALID_TYPE: "El desplazamiento debe ser un número entero.",
    INVALID_FORMAT: "Usa solo dígitos en el desplazamiento.",
    OUT_OF_RANGE: "El desplazamiento debe estar entre 0 y 2147483647.",
  },
};
const technicianPath = /^technicianIds\.(0|[1-9][0-9]?)$/;
const operations = {
  jobs: "query", agenda: "query", accounts: "query", read: "read",
  create: "create", metadata: "update", assignments: "update",
} as const satisfies Record<string, JobOperation>;
export type JobEndpoint = keyof typeof operations;

const format = ["INVALID_TYPE", "INVALID_FORMAT"] as const;
const range = [...format, "OUT_OF_RANGE"] as const;
const requiredText = ["REQUIRED", ...range] as const;
const requiredId = ["REQUIRED", "INVALID_TYPE", "OUT_OF_RANGE"] as const;
const bodyAndQuery = { body: ["UNEXPECTED_PARAMETER"], query: ["UNEXPECTED_PARAMETER"] } as const;
const mutationBody = { ...bodyAndQuery, body: ["INVALID_TYPE", "UNEXPECTED_PARAMETER"] } as const;
const pagination = { "query.limit": range, "query.offset": range };
const schedule = { "query.status": format, "query.from": format, "query.to": range };
const metadata = {
  name: requiredText, description: range, location: requiredText, clientId: requiredId,
  startDate: ["REQUIRED", ...format], endDate: requiredText,
} as const;
const team = { supervisorId: requiredId, technicianIds: ["INVALID_TYPE", "OUT_OF_RANGE"] } as const;

// D3 Validation and safe errors limits field feedback to the request's fields and documented detail codes.
const validationFields: Record<JobEndpoint, Record<string, readonly ValidationCode[]>> = {
  jobs: {
    ...bodyAndQuery, ...pagination, ...schedule,
    "query.q": requiredText, "query.clientId": range, "query.supervisorId": range, "query.technicianId": range,
  },
  agenda: { ...bodyAndQuery, ...pagination, ...schedule, "query.accountId": range },
  accounts: { ...bodyAndQuery, ...pagination, "query.role": ["REQUIRED", ...format], "query.q": requiredText },
  read: bodyAndQuery,
  create: {
    ...mutationBody, ...metadata, ...team,
    jobCode: requiredText, "Idempotency-Key": ["REQUIRED", "INVALID_FORMAT"],
  },
  metadata: {
    ...mutationBody, ...metadata, version: requiredId,
    clientId: ["INVALID_TYPE", "OUT_OF_RANGE"], startDate: format, endDate: range,
  },
  assignments: { ...mutationBody, ...team, technicianIds: requiredId, version: requiredId },
};

function acceptsDetail(endpoint: JobEndpoint, field: string, code: ValidationCode, technicianIds: readonly number[]) {
  const slot = technicianPath.exec(field);
  if (slot && (endpoint === "create" || endpoint === "assignments")) {
    const index = Number(slot[1]);
    if (index >= technicianIds.length || !Object.hasOwn(technicianIds, index)) return false;
    if (code === "INVALID_TYPE" || code === "OUT_OF_RANGE") return true;
    if (code !== "DUPLICATE") return false;
    const id = technicianIds[index];
    if (!isInt32(id)) return false;
    for (let prior = 0; prior < index; prior++) {
      if (Object.hasOwn(technicianIds, prior) && technicianIds[prior] === id) return true;
    }
    return false;
  }
  const fields = validationFields[endpoint];
  return Object.hasOwn(fields, field) && fields[field].includes(code);
}

function fieldMessage(field: string, code: ValidationCode) {
  if (code === "OUT_OF_RANGE") {
    if (field === "clientId") return "Selecciona un cliente disponible.";
    if (field === "supervisorId" || field === "query.accountId" || technicianPath.test(field)) {
      return "Selecciona una cuenta activa del perfil indicado.";
    }
    if (field === "endDate" || field === "query.to") return "La fecha final debe ser igual o posterior a la inicial.";
  }
  return queryMessages[field]?.[code] ?? messages[code];
}

export const jobUnavailable: JobFeedback = {
  message: "La obra no está disponible.", fields: {}, recovery: "return-to-list",
};

const failures: Record<string, {
  status: number; message: string; recovery: JobRecovery; field?: string; endpoints?: readonly JobEndpoint[];
}> = {
  BAD_REQUEST: { status: 400, message: "La solicitud no tiene un formato válido.", recovery: "correct-input" },
  SESSION_REQUIRED: { status: 401, message: "Tu sesión terminó. Inicia sesión de nuevo para continuar.", recovery: "sign-in" },
  FORBIDDEN: { status: 403, message: "Tu perfil no tiene permiso para realizar esta acción.", recovery: "none" },
  REQUEST_ORIGIN_REJECTED: {
    status: 403, message: "No pudimos verificar el origen de la solicitud. Abre Omega desde su dirección habitual.", recovery: "none",
  },
  NOT_FOUND: { status: 404, message: jobUnavailable.message, recovery: jobUnavailable.recovery, endpoints: ["read", "metadata", "assignments"] },
  JOB_CODE_TAKEN: {
    status: 409, message: "Este código de obra ya está registrado. Revisa la obra existente.", recovery: "find-existing-job", field: "jobCode",
    endpoints: ["create"],
  },
  JOB_CLOSED: {
    status: 409, message: "La obra está finalizada y no permite cambios.", recovery: "refresh-closed-job", endpoints: ["metadata", "assignments"],
  },
  VERSION_CONFLICT: {
    status: 409, message: "Esta obra cambió mientras la editabas. Actualiza los datos y revisa los cambios.", recovery: "refresh-and-review",
    endpoints: ["metadata", "assignments"],
  },
  JOB_CLIENT_LOCKED: {
    status: 409, message: "No puedes cambiar el cliente porque la obra tiene registros asociados.", recovery: "correct-input", field: "clientId",
    endpoints: ["metadata"],
  },
  IDEMPOTENCY_KEY_REUSED: {
    status: 409, message: "La solicitud ya se utilizó con otros datos. Actualiza antes de volver a guardar.", recovery: "review-before-create",
    endpoints: ["create"],
  },
  PAYLOAD_TOO_LARGE: { status: 413, message: "La solicitud supera el tamaño permitido.", recovery: "correct-input" },
  UNSUPPORTED_MEDIA_TYPE: {
    status: 415, message: "Envía la solicitud en formato JSON con una codificación admitida.", recovery: "none",
  },
  INTERNAL_ERROR: { status: 500, message: "No pudimos completar la solicitud. Inténtalo más tarde.", recovery: "retry" },
};

export class JobFailure extends AppError {
  constructor(code: string, status: number | undefined, readonly feedback: JobFeedback) {
    super(code, "completar la solicitud de obras", feedback.message, status);
  }
}

function requestFeedback(message: string, operation: JobOperation): JobFeedback {
  // D3 Concurrency and idempotency specifies distinct recovery after an uncertain create or update.
  if (operation === "create") {
    return {
      message: `${message} No pudimos confirmar si se creó la obra. Reintenta con la misma clave de idempotencia y los mismos datos.`,
      fields: {},
      recovery: "retry-same-create",
    };
  }
  if (operation === "update") {
    return {
      message: `${message} No pudimos confirmar si se guardaron los cambios. Vuelve a cargar el detalle de la obra antes de guardar de nuevo.`,
      fields: {},
      recovery: "refresh-and-review",
    };
  }
  return { message, fields: {}, recovery: "retry" };
}

export function jobValidationFailure(issues: ValidationIssues, endpoint: JobEndpoint): JobFailure {
  const fields = Object.fromEntries(Object.entries(issues).map(([field, code]) => [field, fieldMessage(field, code)]));
  // D3 rejects a version-only PATCH locally, before any request is sent.
  if (endpoint === "metadata" && issues.body === "REQUIRED") {
    fields.body = "Indica al menos un campo para actualizar.";
  }
  const operation = operations[endpoint];
  const message = operation === "query" ? "Revisa los filtros indicados."
    : operation === "read" ? failures.BAD_REQUEST.message : "Revisa los campos indicados antes de guardar.";
  return new JobFailure("VALIDATION_FAILED", 400, { message, fields, recovery: "correct-input" });
}

export function translateJobError(body: unknown, status: number, endpoint: JobEndpoint, technicianIds: readonly number[] = []): JobFailure | undefined {
  if (!isRecord(body)) return;
  const errorCode = body.code;
  if (typeof errorCode !== "string") return;
  const operation = operations[endpoint];
  if (status === 400 && errorCode === "VALIDATION_FAILED") {
    const issues: ValidationIssues = {};
    const details: unknown[] = Array.isArray(body.details) ? body.details : [];
    for (const detail of details) {
      if (!isRecord(detail)) continue;
      const { field, code } = detail;
      if (typeof field === "string" && acceptsDetail(endpoint, field, code as ValidationCode, technicianIds)) issues[field] = code as ValidationCode;
    }
    return jobValidationFailure(issues, endpoint);
  }
  const failure = Object.hasOwn(failures, errorCode) ? failures[errorCode] : undefined;
  if (failure?.status === status && (!failure.endpoints || failure.endpoints.includes(endpoint))) {
    const { message, field, recovery } = failure;
    if (errorCode === "INTERNAL_ERROR") return new JobFailure(errorCode, status, requestFeedback(message, operation));
    return new JobFailure(errorCode, status, { message, fields: field ? { [field]: message } : {}, recovery });
  }
}

export function jobError(error: unknown, operation: JobOperation): JobFeedback {
  const genericMessage = "No pudimos completar la solicitud. Inténtalo de nuevo.";
  const connectionMessage = "No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo.";
  const timeoutMessage = "Omega tardó demasiado en responder. Vuelve a intentarlo.";
  if (error instanceof JobFailure) return error.feedback;
  if ((error as { name?: unknown } | null)?.name === "AbortError") return { message: "", fields: {}, recovery: "cancelled" };
  if (isTimeoutError(error)) {
    const message = operation === "read" || operation === "query" ? timeoutMessage : connectionMessage;
    return requestFeedback(message, operation);
  }
  if (error instanceof AppError) {
    const { status, code } = error;
    if (status === 401) {
      return { message: failures.SESSION_REQUIRED.message, fields: {}, recovery: "sign-in" };
    }
    if (status === 404 && operation === "read") return jobUnavailable;
    if (status === undefined && (code === "NETWORK" || code === "TIMEOUT")) {
      const message = code === "TIMEOUT" && (operation === "read" || operation === "query") ? timeoutMessage : connectionMessage;
      return requestFeedback(message, operation);
    }
    if (status === 504) return requestFeedback(connectionMessage, operation);
    if (status === undefined && code === "INVALID_RESPONSE") {
      return requestFeedback("La respuesta de Omega no tiene el formato esperado.", operation);
    }
    if (((operation === "read" || operation === "query") && status === 500) || status === 502 || status === 503) {
      return requestFeedback(failures.INTERNAL_ERROR.message, operation);
    }
    if (status !== undefined && status >= 400 && status < 500) {
      return { message: genericMessage, fields: {}, recovery: "retry" };
    }
  }
  return requestFeedback(genericMessage, operation);
}
