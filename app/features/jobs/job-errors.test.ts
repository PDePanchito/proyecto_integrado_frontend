import { expect, it, vi } from "vitest";
import type { OperationalJobDetail } from "./job";
import { createJobsApi } from "./job-api";
import { jobError, translateJobError } from "./job-errors";

function getFailure(status: number, body: object) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
  return createJobsApi({ fetcher }).getJob(31, "reader", new AbortController().signal)
    .then(() => expect.unreachable("Expected a GET rejection"), (error: unknown) => error);
}

it.each([
  [400, "BAD_REQUEST", "La solicitud no tiene un formato válido.", "correct-input"],
  [401, "SESSION_REQUIRED", "Tu sesión terminó. Inicia sesión de nuevo para continuar.", "sign-in"],
  [403, "FORBIDDEN", "Tu perfil no tiene permiso para realizar esta acción.", "none"],
  [403, "REQUEST_ORIGIN_REJECTED", "No pudimos verificar el origen de la solicitud. Abre Omega desde su dirección habitual.", "none"],
  [404, "NOT_FOUND", "La obra no está disponible.", "return-to-list"],
  [413, "PAYLOAD_TOO_LARGE", "La solicitud supera el tamaño permitido.", "correct-input"],
  [415, "UNSUPPORTED_MEDIA_TYPE", "Envía la solicitud en formato JSON con una codificación admitida.", "none"],
  [500, "INTERNAL_ERROR", "No pudimos completar la solicitud. Inténtalo más tarde.", "retry"],
] as const)("maps HTTP %s and %s to safe feedback", async (status, code, message, recovery) => {
  const error = await getFailure(status, { code, message: "private server text", existingJobId: 50 });
  expect(error).toMatchObject({ status, code, message });
  expect(jobError(error, "read")).toEqual({ message, recovery, fields: {} });
  expect(error).not.toHaveProperty("existingJobId");
});

it.each([undefined, null, "", {}, { field: "name", code: "REQUIRED" }, []])(
  "keeps a malformed or empty validation details payload %j at form level",
  details => {
    const error = translateJobError({ code: "VALIDATION_FAILED", details }, 400, "create");
    expect(error).toMatchObject({
      code: "VALIDATION_FAILED", status: 400, feedback: {
        message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input", fields: {},
      },
    });
    expect(error?.feedback.fields).toEqual({});
  },
);

it("skips malformed detail entries while retaining valid feedback from the same envelope", () => {
  const failure = translateJobError({
    code: "VALIDATION_FAILED",
    details: [null, [], "name", { field: 42, code: "REQUIRED" }, { field: "name", code: null },
      { field: "name" }, { field: "location", code: "INVALID_FORMAT" }],
  }, 400, "create");
  expect(failure?.feedback.fields).toEqual({ location: "Revisa el formato de este campo." });
});

it.each([null, undefined, "AbortError", new Error("private exception text"), { name: "TypeError", code: "NETWORK" }])(
  "keeps unexpected thrown values %j generic and does not expose their details", error => {
    expect(jobError(error, "read")).toEqual({
      message: "No pudimos completar la solicitud. Inténtalo de nuevo.", recovery: "retry", fields: {},
    });
  },
);

it.each([undefined, null, [], "SESSION_REQUIRED", { code: 401 }, { code: "VALIDATION_FAILED" }])(
  "leaves invalid 401 envelopes %j for HTTP status fallback", body => {
    expect(translateJobError(body, 401, "read")).toBeUndefined();
  },
);

it.each([
  ["jobs", "INVALID_TYPE", ["query.status", "query.from", "query.to",
    "query.clientId", "query.supervisorId", "query.technicianId"], "Revisa el tipo de dato de este campo."],
  ["jobs", "INVALID_FORMAT", ["query.status", "query.from", "query.to",
    "query.clientId", "query.supervisorId", "query.technicianId"], "Revisa el formato de este campo."],
  ["jobs", "OUT_OF_RANGE", ["query.clientId", "query.supervisorId",
    "query.technicianId"], "Revisa el largo o rango permitido."],
  ["agenda", "INVALID_TYPE", ["query.status", "query.from", "query.to", "query.accountId"], "Revisa el tipo de dato de este campo."],
  ["agenda", "INVALID_FORMAT", ["query.status", "query.from", "query.to", "query.accountId"], "Revisa el formato de este campo."],
  ["accounts", "REQUIRED", ["query.role"], "Completa este campo."],
  ["accounts", "INVALID_TYPE", ["query.role"], "Revisa el tipo de dato de este campo."],
  ["accounts", "INVALID_FORMAT", ["query.role"], "Revisa el formato de este campo."],
  ["read", "UNEXPECTED_PARAMETER", ["body", "query"], "La solicitud contiene campos no permitidos. Actualiza la página."],
  ["create", "REQUIRED", ["jobCode", "name", "location", "startDate", "endDate", "clientId", "supervisorId",
    "Idempotency-Key"], "Completa este campo."],
  ["create", "INVALID_TYPE", ["body", "jobCode", "name", "description", "location", "startDate", "endDate",
    "clientId", "supervisorId", "technicianIds", "technicianIds.0"], "Revisa el tipo de dato de este campo."],
  ["create", "INVALID_FORMAT", ["jobCode", "name", "description", "location", "startDate", "endDate", "Idempotency-Key"],
    "Revisa el formato de este campo."],
  ["create", "OUT_OF_RANGE", ["jobCode", "name", "location", "description", "technicianIds"], "Revisa el largo o rango permitido."],
  ["create", "OUT_OF_RANGE", ["supervisorId", "technicianIds.99"], "Selecciona una cuenta activa del perfil indicado."],
  ["metadata", "REQUIRED", ["name", "location", "version"], "Completa este campo."],
  ["metadata", "INVALID_TYPE", ["body", "name", "description", "location", "startDate", "endDate", "version", "clientId"],
    "Revisa el tipo de dato de este campo."],
  ["metadata", "INVALID_FORMAT", ["name", "description", "location", "startDate", "endDate"], "Revisa el formato de este campo."],
  ["metadata", "OUT_OF_RANGE", ["name", "description", "location", "version"], "Revisa el largo o rango permitido."],
  ["metadata", "OUT_OF_RANGE", ["endDate"], "La fecha final debe ser igual o posterior a la inicial."],
  ["assignments", "REQUIRED", ["supervisorId", "technicianIds", "version"], "Completa este campo."],
  ["assignments", "INVALID_TYPE", ["body", "supervisorId", "technicianIds", "version", "technicianIds.99"],
    "Revisa el tipo de dato de este campo."],
  ["assignments", "OUT_OF_RANGE", ["technicianIds", "version"], "Revisa el largo o rango permitido."],
  ["assignments", "DUPLICATE", ["technicianIds.99"], "Esta cuenta ya está incluida en la asignación."],
] as const)("maps %s %s details on %j to Spanish feedback", (endpoint, code, paths, message) => {
  const details = paths.map(field => ({ field, code }));
  const failure = translateJobError({ code: "VALIDATION_FAILED", details }, 400, endpoint, Array.from({ length: 100 }, () => 61));
  expect(failure?.feedback.fields).toEqual(Object.fromEntries(paths.map(field => [field, message])));
});

it.each(["jobs", "agenda", "accounts", "read", "create", "metadata", "assignments"] as const)(
  "attaches unexpected-parameter feedback to the containing body and query on %s", endpoint => {
    const details = ["body", "query", "body.unknown", "query.unknown", "constructor"].map(field => ({
      field, code: "UNEXPECTED_PARAMETER",
    }));
    const message = "La solicitud contiene campos no permitidos. Actualiza la página.";
    expect(translateJobError({ code: "VALIDATION_FAILED", details }, 400, endpoint)?.feedback.fields)
      .toEqual({ body: message, query: message });
  },
);

it.each(["create", "assignments"] as const)("accepts slot 99 and rejects noncanonical or out-of-bounds paths on %s", endpoint => {
  const details = ["technicianIds.99", "technicianIds.100", "technicianIds.00", "technicianIds.-1",
    "technicianIds[0]", "technicianIds.0.id"].map(field => ({ field, code: "DUPLICATE" }));
  expect(translateJobError({ code: "VALIDATION_FAILED", details }, 400, endpoint, Array.from({ length: 100 }, () => 61))?.feedback.fields)
    .toEqual({ "technicianIds.99": "Esta cuenta ya está incluida en la asignación." });
});

const createInput = {
  jobCode: "OBR-001", name: "Instalación", location: "Chillán", clientId: 41,
  startDate: "2026-11-23", endDate: "2026-12-04", supervisorId: 51, technicianIds: [61],
};
const current: OperationalJobDetail = {
  id: 31, jobCode: createInput.jobCode, name: createInput.name, location: createInput.location,
  client: { id: createInput.clientId, name: "Agrícola Los Aromos" },
  startDate: createInput.startDate, endDate: createInput.endDate, status: "en_proceso",
  supervisor: { id: 51, displayName: "Supervisora Demo", role: "supervisor", isActive: true }, technicians: [],
  description: null, closedAt: null, version: 1,
  createdAt: "2026-11-23T12:00:00Z", updatedAt: "2026-11-23T12:00:00Z",
};
const key = "cc4a7e27-70ea-4208-94a8-779c3d540b85";
const signal = () => new AbortController().signal;

function validationApi(details: { field: string; code: string; value?: number }[]) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED", message: "private server text", details,
  }, { status: 400 }));
  return createJobsApi({ fetcher });
}

const queryEndpoints = [
  ["jobs", (api: ReturnType<typeof validationApi>) => api.listJobs({ status: "en_proceso" }, "reader", signal())],
  ["agenda", (api: ReturnType<typeof validationApi>) => api.listAgenda({ status: "en_proceso" }, signal())],
  ["accounts", (api: ReturnType<typeof validationApi>) => api.listAssignableAccounts({ role: "supervisor" }, signal())],
] as const;

for (const [endpoint, run] of queryEndpoints) {
  it.each([
    ["INVALID_TYPE", {
      "query.q": "El término de búsqueda debe ser texto.",
      "query.limit": "El límite de resultados debe ser un número entero.",
      "query.offset": "El desplazamiento debe ser un número entero.",
    }],
    ["INVALID_FORMAT", {
      "query.q": "Revisa el formato del término de búsqueda.",
      "query.limit": "Usa solo dígitos en el límite de resultados.",
      "query.offset": "Usa solo dígitos en el desplazamiento.",
    }],
    ["OUT_OF_RANGE", {
      "query.q": "El término de búsqueda debe tener entre 1 y 100 caracteres.",
      "query.limit": "El límite de resultados debe estar entre 1 y 100.",
      "query.offset": "El desplazamiento debe estar entre 0 y 2147483647.",
    }],
    ["REQUIRED", { "query.q": "Ingresa un término de búsqueda." }],
    ["DUPLICATE", {}],
  ] as const)(`maps only supported ${endpoint} search and pagination details for %s`, async (code, messages) => {
    const details = ["query.q", "query.limit", "query.offset"].map(field => ({ field, code }));
    const fields = Object.fromEntries(Object.entries(messages).filter(([field]) => endpoint !== "agenda" || field !== "query.q"));
    const error = await run(validationApi(details)).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", status: 400 });
    expect(jobError(error, "query")).toMatchObject({ message: "Revisa los filtros indicados.", recovery: "correct-input" });
    expect(jobError(error, "query").fields).toEqual(fields);
  });
}

it("maps only agenda filters and request summaries on an agenda GET", async () => {
  const api = validationApi([
    { field: "query.accountId", code: "OUT_OF_RANGE" },
    { field: "query.to", code: "OUT_OF_RANGE" },
    { field: "query.limit", code: "OUT_OF_RANGE" },
    { field: "query.offset", code: "INVALID_TYPE" },
    { field: "query", code: "UNEXPECTED_PARAMETER" },
    { field: "body", code: "UNEXPECTED_PARAMETER" },
    { field: "query.offset", code: "FUTURE_CODE" },
    { field: "query.to", code: "DUPLICATE" },
    { field: "query.role", code: "REQUIRED" },
    { field: "query.clientId", code: "OUT_OF_RANGE" },
    { field: "query.page", code: "OUT_OF_RANGE" },
    { field: "query.secret", code: "REQUIRED" },
    { field: "__proto__", code: "REQUIRED" },
    { field: "technicianIds.1", code: "OUT_OF_RANGE" },
    { field: "Idempotency-Key", code: "INVALID_FORMAT" },
  ]);
  const error = await api.listAgenda({ status: "en_proceso" }, signal()).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
  expect(jobError(error, "query")).toEqual({
    message: "Revisa los filtros indicados.", recovery: "correct-input",
    fields: {
      "query.accountId": "Selecciona una cuenta activa del perfil indicado.",
      "query.to": "La fecha final debe ser igual o posterior a la inicial.",
      "query.limit": "El límite de resultados debe estar entre 1 y 100.",
      "query.offset": "El desplazamiento debe ser un número entero.",
      query: "La solicitud contiene campos no permitidos. Actualiza la página.",
      body: "La solicitud contiene campos no permitidos. Actualiza la página.",
    },
  });
});

it("maps indexed assignment and version errors on PUT", async () => {
  const api = validationApi([
    { field: "technicianIds.1", code: "OUT_OF_RANGE", value: 43 },
    { field: "technicianIds.1", code: "INVALID_FORMAT" },
    { field: "technicianIds.100", code: "OUT_OF_RANGE" },
    { field: "version", code: "INVALID_TYPE" },
    { field: "clientId", code: "OUT_OF_RANGE" },
    { field: "Idempotency-Key", code: "INVALID_FORMAT" },
  ]);
  const error = await api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [61, 62, 63] }, signal(), current)
    .catch((failure: unknown) => failure);
  expect(jobError(error, "update")).toEqual({
    message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input",
    fields: {
      "technicianIds.1": "Selecciona una cuenta activa del perfil indicado.",
      version: "Revisa el tipo de dato de este campo.",
    },
  });
});

it("ignores PUT errors for slots outside the submitted technician array", async () => {
  const api = validationApi([
    { field: "technicianIds.0", code: "OUT_OF_RANGE" },
    { field: "technicianIds.1", code: "OUT_OF_RANGE" },
    { field: "technicianIds.99", code: "DUPLICATE" },
  ]);
  const error = await api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [61] }, signal(), current)
    .catch((failure: unknown) => failure);
  expect(jobError(error, "update").fields).toEqual({
    "technicianIds.0": "Selecciona una cuenta activa del perfil indicado.",
  });
});

it("ignores indexed POST feedback when technicians were omitted", async () => {
  const api = validationApi([{ field: "technicianIds.0", code: "OUT_OF_RANGE" }]);
  const error = await api.createJob({ ...createInput, technicianIds: undefined }, key, signal()).catch((failure: unknown) => failure);
  expect(jobError(error, "create").fields).toEqual({});
});

it.each(["technicianIds", "body"])("ignores inapplicable POST required feedback for %s", async field => {
  const api = validationApi([{ field, code: "REQUIRED" }]);
  const error = await api.createJob({ ...createInput, technicianIds: undefined }, key, signal()).catch((failure: unknown) => failure);
  expect(jobError(error, "create").fields).toEqual({});
});

it("keeps PUT technician array requirements without a PATCH body instruction", async () => {
  const api = validationApi([{ field: "technicianIds", code: "REQUIRED" }, { field: "body", code: "REQUIRED" }]);
  const error = await api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), current)
    .catch((failure: unknown) => failure);
  expect(jobError(error, "update").fields).toEqual({ technicianIds: "Completa este campo." });
});

it("reserves the update instruction for a locally rejected version-only PATCH", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED", details: [{ field: "body", code: "REQUIRED" }],
  }, { status: 400 }));
  const api = createJobsApi({ fetcher });
  const versionOnly = await api.updateJob(31, { version: 1 }, signal(), current).catch((failure: unknown) => failure);
  expect(jobError(versionOnly, "update").fields).toEqual({ body: "Indica al menos un campo para actualizar." });
  expect(fetcher).not.toHaveBeenCalled();

  const withChanges = await api.updateJob(31, { version: 1, name: "Otra obra" }, signal(), current).catch((failure: unknown) => failure);
  expect(jobError(withChanges, "update").fields).toEqual({});
});

it("maps client, metadata and idempotency header errors on POST", async () => {
  const api = validationApi([
    { field: "clientId", code: "OUT_OF_RANGE" },
    { field: "clientId", code: "FUTURE_CODE" },
    { field: "endDate", code: "OUT_OF_RANGE" },
    { field: "name", code: "REQUIRED" },
    { field: "Idempotency-Key", code: "INVALID_FORMAT" },
    { field: "Idempotency-Key", code: "OUT_OF_RANGE" },
    { field: "query.accountId", code: "OUT_OF_RANGE" },
    { field: "version", code: "INVALID_TYPE" },
  ]);
  const error = await api.createJob(createInput, key, signal()).catch((failure: unknown) => failure);
  expect(jobError(error, "create")).toEqual({
    message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input",
    fields: {
      clientId: "Selecciona un cliente disponible.",
      endDate: "La fecha final debe ser igual o posterior a la inicial.",
      name: "Completa este campo.",
      "Idempotency-Key": "Revisa el formato de este campo.",
    },
  });
});

it("keeps metadata and version feedback on PATCH without attaching assignment errors", async () => {
  const api = validationApi([
    { field: "clientId", code: "OUT_OF_RANGE" },
    { field: "version", code: "OUT_OF_RANGE" },
    { field: "supervisorId", code: "OUT_OF_RANGE" },
    { field: "technicianIds.1", code: "DUPLICATE" },
    { field: "jobCode", code: "INVALID_FORMAT" },
  ]);
  const error = await api.updateJob(31, { version: 1, clientId: 41 }, signal(), current).catch((failure: unknown) => failure);
  expect(jobError(error, "update").fields).toEqual({
    clientId: "Selecciona un cliente disponible.",
    version: "Revisa el largo o rango permitido.",
  });
});

it("keeps a PATCH 400 carrying VERSION_CONFLICT separate from a genuine conflict", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: "VERSION_CONFLICT", message: "PRIVATE_CONFLICT_MARKER",
  }, { status: 400 }));
  const api = createJobsApi({ fetcher });
  const rejected = vi.fn();
  await api.updateJob(31, { version: 1, name: "Obra" }, signal(), current)
    .then(() => expect.unreachable("Expected a rejection"), rejected);
  expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 400, code: "HTTP_400" }));
  expect(jobError(rejected.mock.calls[0][0], "update")).toEqual({
    message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
  });
});

it.each([
  [new Array<number>(1), 0], [[NaN], 0], [[-1, -1], 1], [[2147483648, 2147483648], 1], [[61, 62], 1],
] as const)("ignores a duplicate detail for a missing, invalid or unique ID (%j at %i)", (ids, slot) => {
  const details = [{ field: `technicianIds.${slot}`, code: "DUPLICATE" }];
  expect(translateJobError({ code: "VALIDATION_FAILED", details }, 400, "assignments", ids)?.feedback.fields).toEqual({});
});

it("explains the version-only PATCH shape even when the version is invalid", async () => {
  const fetcher = vi.fn<typeof fetch>();
  const api = createJobsApi({ fetcher });
  await expect(api.updateJob(31, { version: 0 }, signal(), current)).rejects.toMatchObject({
    code: "VALIDATION_FAILED", status: 400, feedback: {
      message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input",
      fields: { version: "Revisa el largo o rango permitido.", body: "Indica al menos un campo para actualizar." },
    },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  [409, "FUTURE_CODE", "No pudimos completar la solicitud. Inténtalo de nuevo.", "retry"],
  [404, "JOB_CLOSED", "La obra no está disponible.", "return-to-list"],
  [500, "toString", "No pudimos completar la solicitud. Inténtalo más tarde.", "retry"],
] as const)("falls back to safe status feedback for HTTP %s with code %s", async (status, code, message, recovery) => {
  const error = await getFailure(status, { code, message: "private server text" });
  expect(error).toMatchObject({ status, code: `HTTP_${status}` });
  expect(jobError(error, "read")).toEqual({ message, fields: {}, recovery });
});

it.each([[409, "JOB_CODE_TAKEN"], [404, "NOT_FOUND"]] as const)(
  "uses generic list feedback for HTTP %s with code %s", async (status, code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code }, { status }));
    const api = createJobsApi({ fetcher });
    const error = await api.listJobs({ status: "en_proceso" }, "reader", signal()).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ status, code: `HTTP_${status}` });
    expect(jobError(error, "query")).toEqual({
      message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
    });
  },
);

it.each([
  [502, "No pudimos completar la solicitud. Inténtalo más tarde."],
  [503, "No pudimos completar la solicitud. Inténtalo más tarde."],
  [504, "No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo."],
] as const)("maps proxy HTTP %s to Spanish feedback and write recovery", async (status, message) => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response("<html>private proxy text</html>", { status }));
  const api = createJobsApi({ fetcher });
  const rejected = vi.fn();
  for (const request of [
    api.getJob(31, "reader", signal()),
    api.createJob(createInput, key, signal()),
    api.updateJob(31, { version: 1, name: "Obra" }, signal(), current),
    api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), current),
  ]) {
    await expect(request).rejects.toMatchObject({ status, code: `HTTP_${status}` });
    await request.then(undefined, rejected);
  }
  const [readError, createError, updateError, assignmentError] = rejected.mock.calls.map(([error]) => error);
  expect(jobError(readError, "read")).toEqual({ message, recovery: "retry", fields: {} });
  expect(jobError(createError, "create")).toEqual({
    message: `${message} No pudimos confirmar si se creó la obra. Reintenta con la misma clave de idempotencia y los mismos datos.`,
    recovery: "retry-same-create", fields: {},
  });
  expect(jobError(updateError, "update")).toEqual({
    message: `${message} No pudimos confirmar si se guardaron los cambios. Vuelve a cargar el detalle de la obra antes de guardar de nuevo.`,
    recovery: "refresh-and-review", fields: {},
  });
  expect(jobError(assignmentError, "update")).toEqual(jobError(updateError, "update"));
});

it.each([
  ["DUPLICATE", {}],
  ["OUT_OF_RANGE", { "technicianIds.0": "Selecciona una cuenta activa del perfil indicado." }],
] as const)("maps technician slot zero only when appropriate for %s", async (code, fields) => {
  for (const operation of ["create", "update"] as const) {
    const api = validationApi([{ field: "technicianIds.0", code }]);
    const pending = operation === "create" ? api.createJob(createInput, key, signal())
      : api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [61] }, signal(), current);
    const error = await pending.catch((failure: unknown) => failure);
    expect(jobError(error, operation)).toEqual({
      message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input", fields,
    });
  }
});

it.each(["POST", "PUT"] as const)("rejects duplicate technicians in %s before transport", async method => {
  const fetcher = vi.fn<typeof fetch>();
  const api = createJobsApi({ fetcher });
  const technicianIds = [61, 61];
  const pending = method === "POST" ? api.createJob({ ...createInput, technicianIds }, key, signal())
    : api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds }, signal(), current);
  const rejected = vi.fn();
  const fulfilled = vi.fn();
  await pending.then(fulfilled, rejected);
  expect(fulfilled).not.toHaveBeenCalled();
  expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "VALIDATION_FAILED", status: 400 }));
  expect(jobError(rejected.mock.calls[0][0], method === "POST" ? "create" : "update")).toEqual({
    message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input",
    fields: { "technicianIds.1": "Esta cuenta ya está incluida en la asignación." },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["POST", "PUT"] as const)("ignores duplicate feedback for a unique technician in %s", async method => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED",
    details: [{ field: "technicianIds.1", code: "DUPLICATE" }, { field: "technicianIds.0", code: "OUT_OF_RANGE" }],
  }, { status: 400 }));
  const api = createJobsApi({ fetcher });
  const technicianIds = [61, 62];
  const operation = method === "POST" ? "create" : "update";
  const pending = method === "POST" ? api.createJob({ ...createInput, technicianIds }, key, signal())
    : api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds }, signal(), current);
  technicianIds[1] = 61;
  await expect(pending).rejects.toMatchObject({ code: "VALIDATION_FAILED", status: 400 });
  await pending.then(undefined, error => expect(jobError(error, operation)).toEqual({
    message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input",
    fields: { "technicianIds.0": "Selecciona una cuenta activa del perfil indicado." },
  }));
  expect(fetcher).toHaveBeenCalledOnce();
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).technicianIds).toEqual([61, 62]);
});

it.each(["create", "assignments"] as const)("translates a later duplicate occurrence for %s", endpoint => {
  const technicianIds = [61, 62, 61];
  const laterOccurrence = technicianIds.findIndex((id, index) => technicianIds.indexOf(id) < index);
  const error = translateJobError({
    code: "VALIDATION_FAILED",
    details: [
      { field: "technicianIds.0", code: "OUT_OF_RANGE" },
      { field: `technicianIds.${laterOccurrence}`, code: "DUPLICATE" },
      { field: `technicianIds.${technicianIds.length}`, code: "DUPLICATE" },
    ],
  }, 400, endpoint, technicianIds);
  expect(error).toMatchObject({ code: "VALIDATION_FAILED", status: 400 });
  expect(error?.feedback).toEqual({
    message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input",
    fields: {
      "technicianIds.0": "Selecciona una cuenta activa del perfil indicado.",
      "technicianIds.2": "Esta cuenta ya está incluida en la asignación.",
    },
  });
});

it.each([
  ["query.to", "La fecha final debe ser igual o posterior a la inicial.", "query",
    (api: ReturnType<typeof validationApi>) => api.listJobs({ status: "en_proceso" }, "reader", signal())],
  ["query.offset", "El desplazamiento debe estar entre 0 y 2147483647.", "query",
    (api: ReturnType<typeof validationApi>) => api.listAgenda({ status: "en_proceso" }, signal())],
  ["supervisorId", "Selecciona una cuenta activa del perfil indicado.", "update",
    (api: ReturnType<typeof validationApi>) => api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), current)],
] as const)("maps OUT_OF_RANGE for %s through its endpoint", async (field, feedback, operation, run) => {
  const error = await run(validationApi([{ field, code: "OUT_OF_RANGE" }])).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "VALIDATION_FAILED", status: 400 });
  expect(jobError(error, operation)).toEqual({
    message: operation === "query" ? "Revisa los filtros indicados." : "Revisa los campos indicados antes de guardar.",
    recovery: "correct-input", fields: { [field]: feedback },
  });
});


it("maps indexed POST validation against the submitted technician array", async () => {
  const api = validationApi([
    { field: "technicianIds.0", code: "OUT_OF_RANGE" },
    { field: "technicianIds.1", code: "OUT_OF_RANGE" },
  ]);
  const rejected = vi.fn();
  const fulfilled = vi.fn();
  await api.createJob(createInput, key, signal()).then(fulfilled, rejected);
  expect(fulfilled).not.toHaveBeenCalled();
  expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "VALIDATION_FAILED", status: 400 }));
  expect(jobError(rejected.mock.calls[0][0], "create")).toEqual({
    message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input",
    fields: { "technicianIds.0": "Selecciona una cuenta activa del perfil indicado." },
  });
});

it.each([
  [400, "BAD_REQUEST", "La solicitud no tiene un formato válido.", "correct-input"],
  [403, "FORBIDDEN", "Tu perfil no tiene permiso para realizar esta acción.", "none"],
  [403, "REQUEST_ORIGIN_REJECTED", "No pudimos verificar el origen de la solicitud. Abre Omega desde su dirección habitual.", "none"],
  [413, "PAYLOAD_TOO_LARGE", "La solicitud supera el tamaño permitido.", "correct-input"],
  [415, "UNSUPPORTED_MEDIA_TYPE", "Envía la solicitud en formato JSON con una codificación admitida.", "none"],
] as const)("maps mutation HTTP %s %s to exact feedback", async (status, code, message, recovery) => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ code }, { status }));
  const api = createJobsApi({ fetcher });
  for (const [operation, run] of [
    ["create", () => api.createJob(createInput, key, signal())],
    ["update", () => api.updateJob(31, { version: 1, name: "Obra" }, signal(), current)],
    ["update", () => api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), current)],
  ] as const) {
    const fulfilled = vi.fn();
    const rejected = vi.fn();
    await run().then(fulfilled, rejected);
    expect(fulfilled).not.toHaveBeenCalled();
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code, status, message }));
    expect(jobError(rejected.mock.calls[0][0], operation)).toEqual({ message, recovery, fields: {} });
  }
});

it("ignores every entry in a nonempty malformed jobs validation array", () => {
  const error = translateJobError({
    code: "VALIDATION_FAILED",
    details: [null, [], "name", { field: 42, code: "REQUIRED" }, { field: "name", code: null }, { field: "name" }],
  }, 400, "create");
  expect(error?.feedback.fields).toEqual({});
});
