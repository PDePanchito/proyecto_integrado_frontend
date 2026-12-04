import { expect, it, vi } from "vitest";
import type { CreateJobInput, JobFilters, JobsApi } from "./job";
import { createJobsApi, findJobByCode } from "./job-api";
import { jobError } from "./job-errors";

const createInput: CreateJobInput = {
  jobCode: "OBR-001", name: "Instalación", location: "Chillán", clientId: 41,
  startDate: "2026-11-23", endDate: "2026-12-04", supervisorId: 51, technicianIds: [61],
};
const key = "CC4A7E27-70EA-4208-94A8-779C3D540B85";
const agendaItem = {
  id: 31, jobCode: createInput.jobCode, name: createInput.name, location: createInput.location,
  client: { id: 41, name: "Agrícola Los Aromos" }, startDate: createInput.startDate,
  endDate: createInput.endDate, status: "en_proceso",
} as const;
const basicSummary = { ...agendaItem, budget: null, version: 1 };
const supervisor = { id: 51, displayName: "Supervisora Demo" };
const technician = { id: 61, displayName: "Técnica Demo", role: "technician", isActive: true };
const summary = { ...basicSummary, supervisor };
const basicDetail = {
  ...basicSummary, description: null, closedAt: null,
  createdAt: "2026-11-23T12:00:00.000Z", updatedAt: "2026-11-23T12:00:00.000Z",
};
const detail = {
  ...basicDetail, supervisor: { ...supervisor, role: "supervisor", isActive: true }, technicians: [technician],
};
const page = (items: unknown[], total = items.length, limit = 20, offset = 0) => ({ items, total, limit, offset });
const signal = () => new AbortController().signal;
const creationReceipt = (body: unknown = detail, location = "/api/jobs/31") =>
  Response.json(body, { status: 201, headers: { Location: location } });

function setup(...responses: Response[]) {
  const fetcher = vi.fn<typeof fetch>();
  for (const response of responses) fetcher.mockResolvedValueOnce(response);
  return { api: createJobsApi({ fetcher }), fetcher };
}

it("sends the seven documented requests with exact paths, headers and JSON fields", async () => {
  const account = { ...supervisor, role: "supervisor" };
  const patch = { version: 1, description: null, name: "Obra norte" };
  const assignments = { version: 2, supervisorId: 51, technicianIds: [] };
  const patched = { ...detail, name: patch.name, version: 2 };
  const reassigned = { ...patched, technicians: [], version: 3 };
  const { api, fetcher } = setup(
    Response.json(page([summary], 2, 1, 1)), Response.json(detail),
    creationReceipt(),
    Response.json(patched), Response.json(reassigned), Response.json(page([account])),
    Response.json(page([{ ...agendaItem, status: "finalizada" }])),
  );
  const requestSignal = signal();
  await expect(api.listJobs({
    status: "en_proceso", clientId: 41, q: "  OBR_%  ", supervisorId: 51, technicianId: 61,
    from: "2026-11-23", to: "2026-12-04", limit: 1, offset: 1,
  }, "management", requestSignal)).resolves.toEqual(page([summary], 2, 1, 1));
  await expect(api.getJob(31, "technician", requestSignal)).resolves.toEqual(detail);
  await expect(api.createJob({ ...createInput, jobCode: " OBR-001 ", name: " Instalación " }, key, requestSignal)).resolves.toEqual(detail);
  await expect(api.updateJob(31, { ...patch, description: " " }, requestSignal)).resolves.toEqual(patched);
  await expect(api.replaceAssignments(31, assignments, requestSignal)).resolves.toEqual(reassigned);
  await expect(api.listAssignableAccounts({ role: "supervisor", q: "Demo" }, requestSignal)).resolves.toEqual(page([account]));
  await expect(api.listAgenda({ status: "finalizada", accountId: 61, from: "2026-11-23" }, requestSignal))
    .resolves.toEqual(page([{ ...agendaItem, status: "finalizada" }]));

  expect(fetcher.mock.calls.map(([url, init]) => ({
    url: String(url), method: init?.method, headers: init?.headers,
    body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
  }))).toEqual([
    { url: window.location.origin + "/api/jobs?status=en_proceso&q=OBR_%25&clientId=41&supervisorId=51&technicianId=61&from=2026-11-23&to=2026-12-04&limit=1&offset=1", method: "GET" },
    { url: window.location.origin + "/api/jobs/31", method: "GET" },
    {
      url: window.location.origin + "/api/jobs", method: "POST", body: createInput,
      headers: { "Content-Type": "application/json", "X-Omega-Request": "1", "Idempotency-Key": key.toLowerCase() },
    },
    {
      url: window.location.origin + "/api/jobs/31", method: "PATCH", body: patch,
      headers: { "Content-Type": "application/json", "X-Omega-Request": "1" },
    },
    {
      url: window.location.origin + "/api/jobs/31/assignments", method: "PUT", body: assignments,
      headers: { "Content-Type": "application/json", "X-Omega-Request": "1" },
    },
    { url: window.location.origin + "/api/jobs/assignable-accounts?role=supervisor&q=Demo&limit=20&offset=0", method: "GET" },
    { url: window.location.origin + "/api/agenda?status=finalizada&accountId=61&from=2026-11-23&limit=20&offset=0", method: "GET" },
  ]);
  for (const [, init] of fetcher.mock.calls) {
    expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) });
  }
});

it.each([
  ["another job code", creationReceipt({ ...detail, jobCode: "OTHER-CODE" })],
  ["another job location", creationReceipt(detail, "/api/jobs/32")],
  ["a missing location", Response.json(detail, { status: 201 })],
  ["another name", creationReceipt({ ...detail, name: "Otra obra" })],
  ["a non-null description when omitted", creationReceipt({ ...detail, description: "Otra descripción" })],
  ["another work location", creationReceipt({ ...detail, location: "Talca" })],
  ["another client ID", creationReceipt({ ...detail, client: { ...detail.client, id: 42 } })],
  ["another start date", creationReceipt({ ...detail, startDate: "2026-11-24" })],
  ["another end date", creationReceipt({ ...detail, endDate: "2026-12-05" })],
  ["another supervisor ID", creationReceipt({ ...detail, supervisor: { ...detail.supervisor, id: 52 } })],
  ["no technicians instead of the submitted technician", creationReceipt({ ...detail, technicians: [] })],
  ["another technician ID", creationReceipt({ ...detail, technicians: [{ ...technician, id: 62 }] })],
  ["a version other than one", creationReceipt({ ...detail, version: 8 })],
] as const)("requires creation reconciliation for a receipt with %s", async (_kind, response) => {
  const { api } = setup(response);
  const error = await api.createJob(createInput, key, signal()).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "create").recovery).toBe("retry-same-create");
});

it("accepts create receipts with omitted defaults or reordered technician IDs", async () => {
  const defaults = { ...detail, technicians: [] };
  const assigned = {
    ...detail, id: 32, jobCode: "OBR-002", description: "Instalación eléctrica",
    technicians: [technician, { ...technician, id: 62 }],
  };
  const secondKey = "CC4A7E27-70EA-4208-94A8-779C3D540B86";
  const { api, fetcher } = setup(creationReceipt(defaults), creationReceipt(assigned, "/api/jobs/32"));
  await expect(api.createJob({ ...createInput, technicianIds: undefined }, key, signal())).resolves.toEqual(defaults);
  await expect(api.createJob({
    ...createInput, jobCode: assigned.jobCode, description: " Instalación eléctrica ", technicianIds: [62, 61],
  }, secondKey, signal())).resolves.toEqual(assigned);
  expect(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key")))
    .toEqual([key.toLowerCase(), secondKey.toLowerCase()]);
});

it("requires creation reconciliation for unexpected technicians when the team was omitted", async () => {
  const { api } = setup(creationReceipt());
  await expect(api.createJob({ ...createInput, technicianIds: undefined }, key, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["name", { name: "Otra obra" }],
  ["description", { description: "Nueva descripción" }],
  ["location", { location: "Talca" }],
  ["client ID", { clientId: 42 }],
  ["start date", { startDate: "2026-11-24" }],
  ["end date", { endDate: "2026-12-05" }],
] as const)("requires update reconciliation when PATCH returns the old %s", async (_field, patch) => {
  for (const version of [7, 8]) {
    const { api } = setup(Response.json({ ...detail, version }));
    const error = await api.updateJob(31, { version: 7, ...patch }, signal(), detail).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
    expect(jobError(error, "update").recovery).toBe("refresh-and-review");
  }
});

it("accepts a normalized PATCH receipt with an omitted description retained", async () => {
  const updated = { ...detail, version: 8, name: "Otra obra", description: "Descripción previa" };
  const { api } = setup(Response.json(updated));
  await expect(api.updateJob(31, { version: 7, name: " Otra obra " }, signal())).resolves.toEqual(updated);
});

it("requires a version increment for an effective date-only PATCH", async () => {
  const patch = { version: 7, startDate: "2026-11-24" };
  const updated = { ...detail, startDate: patch.startDate, version: 8 };
  const { api } = setup(Response.json(updated), Response.json({ ...updated, version: 7 }));
  await expect(api.updateJob(31, patch, signal(), detail)).resolves.toEqual(updated);
  await expect(api.updateJob(31, patch, signal(), detail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("requires the current version for a date-only PATCH with no changes", async () => {
  const patch = { version: 7, endDate: detail.endDate };
  const current = { ...detail, version: 7 };
  const { api } = setup(Response.json(current), Response.json({ ...current, version: 8 }));
  await expect(api.updateJob(31, patch, signal(), detail)).resolves.toEqual(current);
  await expect(api.updateJob(31, patch, signal(), detail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["end date", { startDate: "2026-11-24" }, { endDate: "2026-12-05" }],
  ["start date", { endDate: "2026-12-05" }, { startDate: "2026-11-24" }],
] as const)("requires reconciliation when a date-only PATCH changes the unsubmitted %s", async (_field, dates, changed) => {
  const { api } = setup(Response.json({ ...detail, ...dates, ...changed, version: 8 }));
  const error = await api.updateJob(31, { version: 7, ...dates }, signal(), detail).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "update").recovery).toBe("refresh-and-review");
});

it.each([
  ["a stale version", {}, 7],
  ["a changed unsubmitted end date", { endDate: "2026-12-05" }, 8],
] as const)("rejects a mixed PATCH receipt with %s when only the stored dates are supplied", async (_kind, changes, version) => {
  const patch = { version: 7, name: "Otra obra", startDate: "2026-11-24" };
  const { startDate, endDate } = detail;
  const { api } = setup(Response.json({ ...detail, ...patch, ...changes, version }));
  await expect(api.updateJob(31, patch, signal(), { startDate, endDate })).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("accepts a mixed PATCH receipt with the next version and the merged date interval", async () => {
  const { startDate, endDate } = detail;
  const patch = { version: 7, name: "Otra obra", startDate: "2026-11-24" };
  const updated = { ...detail, ...patch, version: 8 };
  const { api } = setup(Response.json(updated));
  await expect(api.updateJob(31, patch, signal(), { startDate, endDate })).resolves.toEqual(updated);
});

it.each([
  ["name", { name: "Otra obra" }, { name: "Otra obra" }],
  ["description", { description: "Nueva descripción" }, { description: "Nueva descripción" }],
  ["location", { location: "Talca" }, { location: "Talca" }],
  ["client ID", { clientId: 42 }, { client: { ...detail.client, id: 42 } }],
] as const)("requires the next version when a mixed PATCH changes only the %s", async (_field, input, changes) => {
  const current = { ...detail, version: 7 };
  const { api } = setup(Response.json({ ...current, ...changes }));
  await expect(api.updateJob(31, { version: 7, startDate: current.startDate, ...input }, signal(), current))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("accepts the current version for a normalized mixed PATCH no-op and rejects a version increment", async () => {
  const current = { ...detail, version: 7 };
  const patch = { version: 7, name: ` ${current.name} `, startDate: current.startDate, description: " " };
  const { api } = setup(Response.json(current), Response.json({ ...current, version: 8 }));
  await expect(api.updateJob(31, patch, signal(), current)).resolves.toEqual(current);
  await expect(api.updateJob(31, patch, signal(), current)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["PATCH", 1], ["PATCH", 9], ["PUT", 1], ["PUT", 9],
] as const)("requires update reconciliation for a %s receipt at version %s when submitted at 7", async (method, version) => {
  const { api } = setup(Response.json({ ...detail, version }));
  const pending = method === "PATCH" ? api.updateJob(31, { version: 7, name: detail.name }, signal())
    : api.replaceAssignments(31, { version: 7, supervisorId: 51, technicianIds: [61] }, signal());
  const error = await pending.catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "update").recovery).toBe("refresh-and-review");
});

it.each([
  ["a different supervisor", { supervisorId: 52, technicianIds: [61] }],
  ["a different technician", { supervisorId: 51, technicianIds: [62] }],
  ["a missing requested technician", { supervisorId: 51, technicianIds: [61, 62] }],
  ["technicians retained after clearing the team", { supervisorId: 51, technicianIds: [] }],
] as const)("requires assignment reconciliation for a receipt with %s", async (_kind, team) => {
  const { api } = setup(Response.json({ ...detail, version: 2 }));
  const error = await api.replaceAssignments(31, { ...team, technicianIds: [...team.technicianIds], version: 1 }, signal())
    .catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "update").recovery).toBe("refresh-and-review");
});

it("accepts current-version no-op edits and matches assignment IDs independently of request order", async () => {
  const current = { ...detail, version: 7, technicians: [technician, { ...technician, id: 62 }] };
  const { api } = setup(Response.json(current), Response.json(current));
  await expect(api.updateJob(31, { version: 7, name: current.name }, signal())).resolves.toEqual(current);
  await expect(api.replaceAssignments(31, { version: 7, supervisorId: 51, technicianIds: [62, 61] }, signal())).resolves.toEqual(current);
});

it("rejects protected mutation fields and missing status before transport", async () => {
  const { api, fetcher } = setup();
  const create = { ...createInput, budgetId: 10 };
  const assignments = { version: 1, supervisorId: 51, technicianIds: [], name: "Obra" };
  for (const request of [
    api.createJob(create, key, signal()),
    api.replaceAssignments(31, assignments, signal()), api.listJobs({} as JobFilters, "reader", signal()),
    api.listAgenda({} as JobFilters, signal()),
  ]) {
    await expect(request).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([{ status: "finalizada" }, { jobCode: "NEW" }])("rejects a PATCH containing the forbidden field %j", async forbidden => {
  const { api, fetcher } = setup(Response.json(detail));
  await expect(api.updateJob(31, { version: 1, name: "Obra", ...forbidden }, signal())).rejects.toMatchObject({
    code: "VALIDATION_FAILED", feedback: { fields: { body: "La solicitud contiene campos no permitidos. Actualiza la página." } },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it("keeps invalid local IDs distinct from a job missing on the server", async () => {
  const { api, fetcher } = setup(Response.json({ code: "NOT_FOUND" }, { status: 404 }));
  for (const request of [
    api.getJob(0, "reader", signal()), api.updateJob(-1, { version: 1, name: "Obra" }, signal()),
    api.replaceAssignments(2147483648, { version: 1, supervisorId: 51, technicianIds: [] }, signal()),
  ]) {
    await expect(request).rejects.toMatchObject({ code: "INVALID_JOB_ID", status: undefined });
  }
  expect(fetcher).not.toHaveBeenCalled();
  await expect(api.getJob(2147483647, "reader", signal())).rejects.toMatchObject({
    code: "NOT_FOUND", status: 404, message: "La obra no está disponible.",
  });
  expect(String(fetcher.mock.calls[0][0])).toBe(window.location.origin + "/api/jobs/2147483647");
});

it("searches both status buckets in order and matches the normalized code on a later page", async () => {
  const openItems = Array.from({ length: 20 }, (_, index) => ({
    ...basicSummary, id: index + 1, jobCode: `OBR-001-${index}`, name: "OBR-001",
  }));
  const closed = { ...basicSummary, status: "finalizada" };
  const closedItems = openItems.map(item => ({ ...item, status: "finalizada" }));
  const { api, fetcher } = setup(
    Response.json(page(openItems, 21)), Response.json(page([{ ...openItems[0], id: 21, jobCode: "OBR-001-20" }], 21, 20, 20)),
    Response.json(page(closedItems, 21)), Response.json(page([closed], 21, 20, 20)),
  );
  await expect(findJobByCode(api, " OBR-001 ", "reader", signal())).resolves.toEqual(closed);
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).search)).toEqual([
    "?status=en_proceso&q=OBR-001&limit=20&offset=0", "?status=en_proceso&q=OBR-001&limit=20&offset=20",
    "?status=finalizada&q=OBR-001&limit=20&offset=0", "?status=finalizada&q=OBR-001&limit=20&offset=20",
  ]);
});

it("stops duplicate recovery at an exact open match and returns undefined for substring-only matches", async () => {
  const open = setup(Response.json(page([basicSummary])));
  await expect(findJobByCode(open.api, " OBR-001 ", "reader", signal())).resolves.toEqual(basicSummary);
  expect(open.fetcher).toHaveBeenCalledTimes(1);

  const similar = { ...basicSummary, jobCode: "OBR-001-X", name: "OBR-001" };
  const noMatch = setup(Response.json(page([similar])), Response.json(page([])));
  await expect(findJobByCode(noMatch.api, "OBR-001", "reader", signal())).resolves.toBeUndefined();
});

it.each(["json", "empty", "unknown"])("dispatches session expiry on a 401 with a %s body", async body => {
  const response = body === "empty" ? new Response(null, { status: 401 })
    : Response.json({ code: body === "json" ? "SESSION_REQUIRED" : "FUTURE_CODE" }, { status: 401 });
  const { api } = setup(response);
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    const error = await api.getJob(31, "reader", signal()).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ status: 401 });
    expect(jobError(error, "read").recovery).toBe("sign-in");
    expect(listener).toHaveBeenCalledTimes(1);
  } finally { window.removeEventListener("omega:session-required", listener); }
});

it.each(["timeout", "caller cancellation"])("handles a stalled 401 body after %s", async interruption => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const response = new Response(null, { status: 401 });
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    vi.spyOn(response, "json").mockImplementation(() => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));
    return response;
  });
  const api = createJobsApi({ fetcher, timeoutMs: 100 });
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    const result = api.getJob(31, "reader", controller.signal).catch((failure: unknown) => failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(response.json).toHaveBeenCalledOnce();
    if (interruption === "timeout") {
      await vi.advanceTimersByTimeAsync(100);
      expect(await result).toMatchObject({ status: 401 });
      expect(jobError(await result, "read").recovery).toBe("sign-in");
      expect(listener).toHaveBeenCalledOnce();
    } else {
      controller.abort();
      expect(await result).toMatchObject({ name: "AbortError" });
      expect(listener).not.toHaveBeenCalled();
    }
  } finally {
    window.removeEventListener("omega:session-required", listener);
    vi.useRealTimers();
  }
});

const protectedRequests = {
  createJob: (api, signal) => api.createJob(createInput, key, signal),
  updateJob: (api, signal) => api.updateJob(31, { version: 7, name: "Obra norte" }, signal),
  replaceAssignments: (api, signal) => api.replaceAssignments(31, { version: 7, supervisorId: 51, technicianIds: [] }, signal),
  getJob: (api, signal) => api.getJob(31, "reader", signal),
  listJobs: (api, signal) => api.listJobs({ status: "en_proceso" }, "reader", signal),
  listAssignableAccounts: (api, signal) => api.listAssignableAccounts({ role: "supervisor" }, signal),
  listAgenda: (api, signal) => api.listAgenda({ status: "en_proceso" }, signal),
} satisfies Record<keyof JobsApi, (api: JobsApi, signal: AbortSignal) => Promise<unknown>>;

for (const [operation, run] of Object.entries(protectedRequests)) {
  it.each(["caller deadline", "navigation cancel"])(`handles a pending 401 body for ${operation} after a %s`, async interruption => {
    const controller = new AbortController();
    const deadline = interruption === "caller deadline";
    const requestSignal = deadline ? AbortSignal.timeout(10) : controller.signal;
    const response = new Response(null, { status: 401 });
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      vi.spyOn(response, "json").mockImplementation(() => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        if (!deadline) controller.abort("navigation");
      }));
      return response;
    });
    const listener = vi.fn();
    window.addEventListener("omega:session-required", listener);
    try {
      const error = await run(createJobsApi({ fetcher }), requestSignal).catch((failure: unknown) => failure);
      expect(response.json).toHaveBeenCalledOnce();
      expect(requestSignal.aborted).toBe(true);
      if (deadline) {
        expect(error).toMatchObject({ status: 401 });
        expect(jobError(error, "read").recovery).toBe("sign-in");
        expect(listener).toHaveBeenCalledOnce();
      } else {
        expect(error).toMatchObject({ name: "AbortError" });
        expect(listener).not.toHaveBeenCalled();
      }
    } finally { window.removeEventListener("omega:session-required", listener); }
  });
}

it.each([400, 403, 409])("keeps a received HTTP %s rejection when its create response body stalls", async status => {
  vi.useFakeTimers();
  const response = new Response(null, { status });
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    vi.spyOn(response, "json").mockImplementation(() => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));
    return response;
  });
  try {
    const api = createJobsApi({ fetcher, timeoutMs: 100 });
    const pending = api.createJob(createInput, key, signal()).catch((failure: unknown) => failure);
    await vi.advanceTimersByTimeAsync(100);
    const error = await pending;
    expect(response.json).toHaveBeenCalledOnce();
    expect(error).toMatchObject({ status, code: `HTTP_${status}` });
    expect(jobError(error, "create")).toEqual({
      message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
    });
  } finally { vi.useRealTimers(); }
});

it("requires same-key create recovery after a transport timeout before headers", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  }));
  try {
    const api = createJobsApi({ fetcher, timeoutMs: 100 });
    const pending = api.createJob(createInput, key, signal()).catch((failure: unknown) => failure);
    await vi.advanceTimersByTimeAsync(100);
    const error = await pending;
    expect(fetcher).toHaveBeenCalledOnce();
    expect(error).toMatchObject({ code: "TIMEOUT", status: undefined });
    expect(jobError(error, "create")).toEqual({
      message: "No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo. No pudimos confirmar si se creó la obra. Reintenta con la misma clave de idempotencia y los mismos datos.",
      fields: {}, recovery: "retry-same-create",
    });
  } finally { vi.useRealTimers(); }
});

it.each([
  ["POST", "retry-same-create", "Reintenta con la misma clave de idempotencia y los mismos datos."],
  ["PATCH", "refresh-and-review", "Vuelve a cargar el detalle de la obra antes de guardar de nuevo."],
  ["PUT", "refresh-and-review", "Vuelve a cargar el detalle de la obra antes de guardar de nuevo."],
] as const)("recovers an uncertain %s after the caller deadline expires during fetch", async (method, recovery, guidance) => {
  const deadline = AbortSignal.timeout(10);
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  }));
  const api = createJobsApi({ fetcher });
  const pending = method === "POST" ? api.createJob(createInput, key, deadline)
    : method === "PATCH" ? api.updateJob(31, { version: 7, name: "Obra norte" }, deadline)
      : api.replaceAssignments(31, { version: 7, supervisorId: 51, technicianIds: [] }, deadline);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.any(URL), expect.objectContaining({ method }));
  const error = await pending.catch((failure: unknown) => failure);
  expect(error).toBe(deadline.reason);
  expect(error).toMatchObject({ name: "TimeoutError" });
  const feedback = jobError(error, method === "POST" ? "create" : "update");
  expect(feedback).toMatchObject({ fields: {}, recovery });
  expect(feedback.message).toMatch(/^No pudimos conectar con Omega\./);
  expect(feedback.message).toContain(guidance);
});

it.each(["FORBIDDEN", "REQUEST_ORIGIN_REJECTED"])("preserves the session on 403 %s", async code => {
  const { api } = setup(Response.json({ code }, { status: 403 }));
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ status: 403, code });
    expect(listener).not.toHaveBeenCalled();
  } finally { window.removeEventListener("omega:session-required", listener); }
});

it("does not fetch a pre-aborted request or expire the session for a late cancelled 401", async () => {
  const controller = new AbortController();
  const listener = vi.fn();
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
    controller.abort("navigation");
    return new Response(null, { status: 401 });
  });
  const api = createJobsApi({ fetcher });
  const preAborted = new AbortController();
  preAborted.abort();
  window.addEventListener("omega:session-required", listener);
  try {
    await expect(api.getJob(31, "reader", preAborted.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
    const error = await api.getJob(31, "reader", controller.signal).catch((failure: unknown) => failure);
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(error).toMatchObject({ name: "AbortError" });
    expect(jobError(error, "read").recovery).toBe("cancelled");
    expect(listener).not.toHaveBeenCalled();
  } finally { window.removeEventListener("omega:session-required", listener); }
});

it("discards a valid jobs page that arrives after the caller aborts the pending GET", async () => {
  const controller = new AbortController();
  let release!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockReturnValue(new Promise(resolve => { release = resolve; }));
  const api = createJobsApi({ fetcher });

  const pending = api.listJobs({ status: "en_proceso" }, "reader", controller.signal);
  expect(fetcher).toHaveBeenCalledOnce();
  controller.abort("navigation");
  release(Response.json(page([basicSummary])));

  const error = await pending.catch((failure: unknown) => failure);
  expect(error).toMatchObject({ name: "AbortError" });
  expect(jobError(error, "query").recovery).toBe("cancelled");
});

it("maps a pre-aborted create with a custom reason to cancellation before fetch", async () => {
  const { api, fetcher } = setup();
  const controller = new AbortController();
  controller.abort("navigation");
  const error = await api.createJob(createInput, key, controller.signal).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ name: "AbortError" });
  expect(jobError(error, "create")).toEqual({ message: "", fields: {}, recovery: "cancelled" });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["GET", "POST", "PATCH"] as const)("uses generic feedback for an unknown 400 on %s", async method => {
  const { api, fetcher } = setup(Response.json({ code: "FUTURE_CODE", message: "private server text" }, { status: 400 }));
  const operation = method === "POST" ? "create" : method === "PATCH" ? "update" : "read";
  const request = method === "POST" ? api.createJob(createInput, key, signal())
    : method === "PATCH" ? api.updateJob(31, { version: 1, name: "Obra" }, signal()) : api.getJob(31, "reader", signal());
  const error = await request.catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "HTTP_400", status: 400 });
  expect(jobError(error, operation)).toEqual({
    message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
  });
  expect(fetcher.mock.calls[0][1]?.method).toBe(method);
});

it.each([
  ["POST", "JOB_CODE_TAKEN", "Este código de obra ya está registrado. Revisa la obra existente.", "find-existing-job", "jobCode"],
  ["POST", "IDEMPOTENCY_KEY_REUSED", "La solicitud ya se utilizó con otros datos. Actualiza antes de volver a guardar.", "review-before-create"],
  ["PATCH", "JOB_CLIENT_LOCKED", "No puedes cambiar el cliente porque la obra tiene registros asociados.", "correct-input", "clientId"],
  ["PATCH", "JOB_CLOSED", "La obra está finalizada y no permite cambios.", "refresh-closed-job"],
  ["PUT", "JOB_CLOSED", "La obra está finalizada y no permite cambios.", "refresh-closed-job"],
  ["PATCH", "VERSION_CONFLICT", "Esta obra cambió mientras la editabas. Actualiza los datos y revisa los cambios.", "refresh-and-review"],
  ["PUT", "VERSION_CONFLICT", "Esta obra cambió mientras la editabas. Actualiza los datos y revisa los cambios.", "refresh-and-review"],
] as const)("maps %s conflict %s through its mutation", async (method, code, message, recovery, field?) => {
  const { api, fetcher } = setup(Response.json({ code, message: "private server text", existingJobId: 50 }, { status: 409 }));
  const request = method === "POST" ? api.createJob(createInput, key, signal())
    : method === "PATCH" ? api.updateJob(31, { version: 1, clientId: 42 }, signal())
      : api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal());
  const error = await request.catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code, status: 409, message });
  expect(jobError(error, method === "POST" ? "create" : "update")).toEqual({
    message, recovery, fields: field ? { [field]: message } : {},
  });
  expect(error).not.toHaveProperty("existingJobId");
  expect(fetcher.mock.calls[0][1]?.method).toBe(method);
});

it.each(["network", "internal error", "unknown server error", "malformed success"])("requires write reconciliation after a %s", async kind => {
  const fetcher = vi.fn<typeof fetch>();
  if (kind === "network") fetcher.mockRejectedValue(new TypeError("private transport details"));
  else if (kind === "internal error") fetcher.mockImplementation(async () => Response.json({ code: "INTERNAL_ERROR" }, { status: 500 }));
  else if (kind === "unknown server error") fetcher.mockImplementation(async () => Response.json({ code: "FUTURE_CODE" }, { status: 500 }));
  else fetcher.mockImplementation(async (_url, init) => new Response("{", { status: init?.method === "POST" ? 201 : 200 }));
  const api = createJobsApi({ fetcher });
  const errorCode = { network: "NETWORK", "internal error": "INTERNAL_ERROR", "unknown server error": "HTTP_500", "malformed success": "INVALID_RESPONSE" }[kind];
  const creation = await api.createJob(createInput, key, signal()).catch((error: unknown) => error);
  expect(creation).toMatchObject({ code: errorCode });
  const feedback = jobError(creation, "create");
  expect(feedback.recovery).toBe("retry-same-create");
  expect(feedback.message).toContain("la misma clave de idempotencia y los mismos datos");
  expect(feedback.message).not.toContain("private transport details");

  fetcher.mockResolvedValueOnce(creationReceipt());
  await expect(api.createJob(createInput, key, signal())).resolves.toEqual(detail);
  expect(fetcher.mock.calls[1][1]).toMatchObject({
    body: fetcher.mock.calls[0][1]?.body, headers: fetcher.mock.calls[0][1]?.headers,
  });
  for (const request of [
    api.updateJob(31, { version: 1, name: "Obra" }, signal()),
    api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal()),
  ]) {
    const error = await request.catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: errorCode });
    expect(jobError(error, "update")).toMatchObject({
      recovery: "refresh-and-review",
      message: expect.stringContaining("Vuelve a cargar el detalle de la obra antes de guardar de nuevo."),
    });
  }
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it("rejects malformed JSON, pagination echo mismatches and incorrect success statuses", async () => {
  const { api } = setup(
    new Response("{"), Response.json(page([], 0, 20, 20)), Response.json(page([], 0, 1)),
    Response.json(page([]), { status: 201 }),
    creationReceipt({ ...detail, status: "finalizada" }),
  );
  const read = () => api.listJobs({ status: "en_proceso" }, "reader", signal());
  for (let index = 0; index < 4; index++) {
    await expect(read()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  }
  await expect(api.createJob(createInput, key, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("rejects a 200 create response with an otherwise valid receipt and Location", async () => {
  const { api } = setup(Response.json(detail, { status: 200, headers: { Location: "/api/jobs/31" } }));
  const error = await api.createJob(createInput, key, signal()).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "create").recovery).toBe("retry-same-create");
});

it("accepts an empty beyond-end jobs page and preserves the reported total", async () => {
  const result = page([], 1, 20, 20);
  const { api } = setup(Response.json(result));
  await expect(api.listJobs({ status: "en_proceso", offset: 20 }, "reader", signal())).resolves.toEqual(result);
});

it("rejects a beyond-end jobs page containing an item", async () => {
  const { api } = setup(Response.json(page([basicSummary], 1, 20, 20)));
  await expect(api.listJobs({ status: "en_proceso", offset: 20 }, "reader", signal()))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([null, 12])("ignores the documented additive budgetId %s on summaries and details", async budgetId => {
  const { api } = setup(Response.json(page([{ ...basicSummary, budgetId }])), Response.json({ ...basicDetail, budgetId }));
  await expect(api.listJobs({ status: "en_proceso" }, "finance", signal())).resolves.toEqual(page([basicSummary]));
  await expect(api.getJob(31, "reader", signal())).resolves.toEqual(basicDetail);
});

it.each([
  { name: " " }, { location: "" }, { description: "" }, { description: " padded " },
  { description: "x".repeat(501) }, { description: undefined }, { closedAt: undefined },
  { closedAt: "2026-11-24T12:00:00Z" }, { budget: undefined }, { budgetId: "12" }, { id: 32 },
  { supervisor: null }, { technicians: [] }, { closedBy: 51 }, { client: { ...agendaItem.client, partyId: 9 } },
  ...["", " ", "x".repeat(201), "A\u0007B"].map(name => ({ client: { ...agendaItem.client, name } })),
])("rejects invalid basic detail fields %j", async invalid => {
  const { api } = setup(Response.json({ ...basicDetail, ...invalid }));
  await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["management", "supervisor", "technician"] as const)("decodes operational detail for %s with retained inactive assignments", async role => {
  const body = { ...detail, technicians: [{ ...technician, isActive: false }] };
  const { api } = setup(Response.json(body));
  await expect(api.getJob(31, role, signal())).resolves.toEqual(body);
});

it.each([
  ["supervisor", { supervisor: { ...detail.supervisor, email: "supervisor@example.test" } }],
  ["technician", { technicians: [{ ...technician, email: "technician@example.test" }] }],
] as const)("rejects extra contact fields on an otherwise valid %s assignment", async (_role, assignment) => {
  const { api } = setup(Response.json({ ...detail, ...assignment }));
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([null, "2026-12-05T15:00:00Z", "2026-12-05T15:00:00+00:00"])("decodes a closed job with closure timestamp %s", async closedAt => {
  const body = { ...basicDetail, status: "finalizada", closedAt };
  const { api } = setup(Response.json(body));
  await expect(api.getJob(31, "finance", signal())).resolves.toEqual(body);
});

it("accepts UTC timestamps using Z or a zero offset and rejects a nonzero offset", async () => {
  const utcDetail = { ...basicDetail, createdAt: "2026-12-01T10:15:00+00:00" };
  const { api } = setup(Response.json(utcDetail), Response.json({ ...utcDetail, createdAt: "2026-12-01T10:15:00+01:00" }));
  await expect(api.getJob(31, "reader", signal())).resolves.toEqual(utcDetail);
  await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("accepts the maximum client name length in detail, register and agenda responses", async () => {
  const client = { ...agendaItem.client, name: "á".repeat(200) };
  const job = { ...basicDetail, client };
  const register = page([{ ...basicSummary, client }]);
  const agenda = page([{ ...agendaItem, client }]);
  const { api } = setup(Response.json(job), Response.json(register), Response.json(agenda));
  await expect(api.getJob(31, "reader", signal())).resolves.toEqual(job);
  await expect(api.listJobs({ status: "en_proceso" }, "reader", signal())).resolves.toEqual(register);
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).resolves.toEqual(agenda);
});

it.each([["register", basicSummary], ["global agenda", agendaItem]] as const)("rejects duplicate job IDs on a %s page", async (kind, item) => {
  const { api } = setup(Response.json(page([item, { ...item, jobCode: "OBR-002" }])));
  const request = kind === "register" ? api.listJobs({ status: "en_proceso" }, "reader", signal())
    : api.listAgenda({ status: "en_proceso" }, signal());
  await expect(request).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([["supervisor", summary], ["technician", basicSummary]] as const)("accepts the %s job summary projection", async (role, item) => {
  const { api } = setup(Response.json(page([item])));
  await expect(api.listJobs({ status: "en_proceso" }, role, signal())).resolves.toEqual(page([item]));
});

it("decodes a list using the status sent before its filters changed", async () => {
  const { api, fetcher } = setup(Response.json(page([basicSummary])));
  const filters: JobFilters = { status: "en_proceso" };
  const request = api.listJobs(filters, "reader", signal());
  filters.status = "finalizada";
  expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get("status")).toBe("en_proceso");
  await expect(request).resolves.toEqual(page([basicSummary]));
});

it("decodes an agenda using the status sent before its filters changed", async () => {
  const { api, fetcher } = setup(Response.json(page([agendaItem])));
  const filters: JobFilters = { status: "en_proceso" };
  const request = api.listAgenda(filters, signal());
  filters.status = "finalizada";
  expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get("status")).toBe("en_proceso");
  await expect(request).resolves.toEqual(page([agendaItem]));
});

it("decodes an account page using the role sent before its filters changed", async () => {
  const account = { ...supervisor, role: "supervisor" };
  const { api, fetcher } = setup(Response.json(page([account])));
  const filters: { role: "supervisor" | "technician" } = { role: "supervisor" };
  const request = api.listAssignableAccounts(filters, signal());
  filters.role = "technician";
  expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get("role")).toBe("supervisor");
  await expect(request).resolves.toEqual(page([account]));
});

it("rejects a blank assignable account label", async () => {
  const { api } = setup(Response.json(page([{ ...supervisor, displayName: "   ", role: "supervisor" }])));
  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("rejects assignment leakage, incorrect projections and statuses across collections", async () => {
  const { api } = setup(
    Response.json(page([summary])), Response.json(page([basicSummary])),
    Response.json(page([{ ...basicSummary, status: "finalizada" }])),
    Response.json(page([{ ...agendaItem, budgetId: null }])),
    Response.json(page([{ ...supervisor, role: "technician" }])),
    Response.json({ ...detail, technicians: [{ ...technician, id: 62 }, technician] }),
  );
  for (const request of [
    api.listJobs({ status: "en_proceso" }, "technician", signal()),
    api.listJobs({ status: "en_proceso" }, "supervisor", signal()),
    api.listJobs({ status: "en_proceso" }, "reader", signal()), api.listAgenda({ status: "en_proceso" }, signal()),
    api.listAssignableAccounts({ role: "supervisor" }, signal()), api.getJob(31, "management", signal()),
  ]) {
    await expect(request).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  }
});
