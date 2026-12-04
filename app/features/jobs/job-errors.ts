import { AppError } from "../../lib/http/errors";
import { isRecord, type ValidationCode, type ValidationIssues } from "./job-validation";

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

function acceptsDetail(endpoint: JobEndpoint, field: string, code: ValidationCode, technicianCount: number) {
  const slot = technicianPath.exec(field);
  if (slot && (endpoint === "create" || endpoint === "assignments")) {
    return Number(slot[1]) < technicianCount && (code === "INVALID_TYPE" || code === "OUT_OF_RANGE" || code === "DUPLICATE");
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
  return messages[code];
}

const failures: Record<string, {
  status: number; message: string; recovery: JobRecovery; field?: string; endpoints?: readonly JobEndpoint[];
}> = {
  BAD_REQUEST: { status: 400, message: "La solicitud no tiene un formato válido.", recovery: "correct-input" },
  SESSION_REQUIRED: { status: 401, message: "Tu sesión terminó. Inicia sesión de nuevo para continuar.", recovery: "sign-in" },
  FORBIDDEN: { status: 403, message: "Tu perfil no tiene permiso para realizar esta acción.", recovery: "none" },
  REQUEST_ORIGIN_REJECTED: {
    status: 403, message: "No pudimos verificar el origen de la solicitud. Abre Omega desde su dirección habitual.", recovery: "none",
  },
  NOT_FOUND: { status: 404, message: "La obra no está disponible.", recovery: "return-to-list", endpoints: ["read", "metadata", "assignments"] },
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

export function jobValidationFailure(issues: ValidationIssues, operation: JobOperation): JobFailure {
  const fields = Object.fromEntries(Object.entries(issues).map(([field, code]) => [field, fieldMessage(field, code)]));
  // D3 rejects a version-only PATCH locally, before any request is sent.
  if (operation === "update" && issues.body === "REQUIRED" && Object.keys(issues).length === 1) {
    fields.body = "Indica al menos un campo para actualizar.";
  }
  const message = operation === "query" ? "Revisa los filtros indicados." : "Revisa los campos indicados antes de guardar.";
  return new JobFailure("VALIDATION_FAILED", 400, { message, fields, recovery: "correct-input" });
}

export function translateJobError(body: unknown, status: number, endpoint: JobEndpoint, technicianCount = 0): JobFailure | undefined {
  if (!isRecord(body) || typeof body.code !== "string") return;
  const operation = operations[endpoint];
  if (status === 400 && body.code === "VALIDATION_FAILED") {
    const issues: ValidationIssues = {};
    if (Array.isArray(body.details)) for (const detail of body.details) {
      if (!isRecord(detail) || typeof detail.field !== "string" || typeof detail.code !== "string") continue;
      const code = detail.code as ValidationCode;
      if (acceptsDetail(endpoint, detail.field, code, technicianCount)) issues[detail.field] = code;
    }
    return jobValidationFailure(issues, operation);
  }
  const failure = Object.hasOwn(failures, body.code) ? failures[body.code] : undefined;
  if (failure?.status === status && (!failure.endpoints || failure.endpoints.includes(endpoint))) {
    const { message, field, recovery } = failure;
    if (body.code === "INTERNAL_ERROR") return new JobFailure(body.code, status, requestFeedback(message, operation));
    return new JobFailure(body.code, status, { message, fields: field ? { [field]: message } : {}, recovery });
  }
}

export function jobError(error: unknown, operation: JobOperation): JobFeedback {
  if (error instanceof JobFailure) return error.feedback;
  if (isRecord(error) && error.name === "AbortError") return { message: "", fields: {}, recovery: "cancelled" };

  const genericMessage = "No pudimos completar la solicitud. Inténtalo de nuevo.";
  const connectionMessage = "No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo.";
  if (isRecord(error) && error.name === "TimeoutError") return requestFeedback(connectionMessage, operation);
  if (error instanceof AppError) {
    if (error.status === 401) {
      return { message: failures.SESSION_REQUIRED.message, fields: {}, recovery: "sign-in" };
    }
    if ((error.status === undefined && (error.code === "NETWORK" || error.code === "TIMEOUT")) || error.status === 504) {
      return requestFeedback(connectionMessage, operation);
    }
    if (error.status === undefined && error.code === "INVALID_RESPONSE") {
      return requestFeedback("La respuesta de Omega no tiene el formato esperado.", operation);
    }
    if (error.status === 502 || error.status === 503) {
      return requestFeedback(failures.INTERNAL_ERROR.message, operation);
    }
    if (error.status !== undefined && error.status >= 400 && error.status < 500) {
      return { message: genericMessage, fields: {}, recovery: "retry" };
    }
  }
  return requestFeedback(genericMessage, operation);
}
