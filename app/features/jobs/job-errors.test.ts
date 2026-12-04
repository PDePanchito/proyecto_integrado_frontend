import { expect, it, vi } from "vitest";
import { createJobsApi } from "./job-api";
import { jobError } from "./job-errors";

function getFailure(status: number, body: object) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }));
  return createJobsApi({ fetcher }).getJob(31, "reader", new AbortController().signal).catch((error: unknown) => error);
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

const createInput = {
  jobCode: "OBR-001", name: "Instalación", location: "Chillán", clientId: 41,
  startDate: "2026-11-23", endDate: "2026-12-04", supervisorId: 51, technicianIds: [61],
};
const key = "cc4a7e27-70ea-4208-94a8-779c3d540b85";
const signal = () => new AbortController().signal;

function validationApi(details: { field: string; code: string; value?: number }[]) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED", message: "private server text", details,
  }, { status: 400 }));
  return createJobsApi({ fetcher });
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
      "query.limit": "Revisa el largo o rango permitido.",
      "query.offset": "Revisa el tipo de dato de este campo.",
      query: "La solicitud contiene campos no permitidos. Actualiza la página.",
      body: "La solicitud contiene campos no permitidos. Actualiza la página.",
    },
  });
});

it("maps indexed assignment and version errors on PUT", async () => {
  const api = validationApi([
    { field: "technicianIds.1", code: "OUT_OF_RANGE", value: 43 },
    { field: "technicianIds.2", code: "DUPLICATE" },
    { field: "technicianIds.1", code: "INVALID_FORMAT" },
    { field: "technicianIds.100", code: "OUT_OF_RANGE" },
    { field: "version", code: "INVALID_TYPE" },
    { field: "clientId", code: "OUT_OF_RANGE" },
    { field: "Idempotency-Key", code: "INVALID_FORMAT" },
  ]);
  const error = await api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [61, 62, 63] }, signal())
    .catch((failure: unknown) => failure);
  expect(jobError(error, "update")).toEqual({
    message: "Revisa los campos indicados antes de guardar.", recovery: "correct-input",
    fields: {
      "technicianIds.1": "Selecciona una cuenta activa del perfil indicado.",
      "technicianIds.2": "Esta cuenta ya está incluida en la asignación.",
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
  const error = await api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [61] }, signal())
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
  const error = await api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal())
    .catch((failure: unknown) => failure);
  expect(jobError(error, "update").fields).toEqual({ technicianIds: "Completa este campo." });
});

it("reserves the update instruction for a locally rejected version-only PATCH", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    code: "VALIDATION_FAILED", details: [{ field: "body", code: "REQUIRED" }],
  }, { status: 400 }));
  const api = createJobsApi({ fetcher });
  const versionOnly = await api.updateJob(31, { version: 1 }, signal()).catch((failure: unknown) => failure);
  expect(jobError(versionOnly, "update").fields).toEqual({ body: "Indica al menos un campo para actualizar." });
  expect(fetcher).not.toHaveBeenCalled();

  const withChanges = await api.updateJob(31, { version: 1, name: "Otra obra" }, signal()).catch((failure: unknown) => failure);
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
  const error = await api.updateJob(31, { version: 1, clientId: 41 }, signal()).catch((failure: unknown) => failure);
  expect(jobError(error, "update").fields).toEqual({
    clientId: "Selecciona un cliente disponible.",
    version: "Revisa el largo o rango permitido.",
  });
});

it.each([[409, "FUTURE_CODE"], [404, "JOB_CLOSED"], [500, "toString"]] as const)(
  "falls back to generic feedback for HTTP %s with code %s", async (status, code) => {
    const error = await getFailure(status, { code, message: "private server text" });
    expect(error).toMatchObject({ status, code: `HTTP_${status}` });
    expect(jobError(error, "read")).toEqual({
      message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
    });
  },
);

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
  const readError = await api.getJob(31, "reader", signal()).catch((failure: unknown) => failure);
  const createError = await api.createJob(createInput, key, signal()).catch((failure: unknown) => failure);
  const updateError = await api.updateJob(31, { version: 1, name: "Obra" }, signal()).catch((failure: unknown) => failure);
  for (const error of [readError, createError, updateError]) {
    expect(error).toMatchObject({ status, code: `HTTP_${status}` });
  }
  expect(jobError(readError, "read")).toEqual({ message, recovery: "retry", fields: {} });
  expect(jobError(createError, "create")).toEqual({
    message: `${message} No pudimos confirmar si se creó la obra. Reintenta con la misma clave de idempotencia y los mismos datos.`,
    recovery: "retry-same-create", fields: {},
  });
  expect(jobError(updateError, "update")).toEqual({
    message: `${message} No pudimos confirmar si se guardaron los cambios. Vuelve a cargar el detalle de la obra antes de guardar de nuevo.`,
    recovery: "refresh-and-review", fields: {},
  });
});
