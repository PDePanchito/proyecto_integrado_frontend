import { AppError } from "../../lib/http/errors";
import { expect, expectTypeOf, it, vi } from "vitest";
import type { AgendaFilters, BasicJobDetail, BasicJobSummary, CreateJobInput, JobFilters, JobPage, JobsApi, OperationalJobDetail, ReplaceJobAssignmentsInput, SupervisedJobSummary, UpdateJobInput } from "./job";
import { createJobsApi, findJobByCode } from "./job-api";
import * as jobDecoders from "./job-decoders";
import { JobFailure, jobError } from "./job-errors";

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
const basicSummary = { ...agendaItem, version: 1 };
const supervisor = { id: 51, displayName: "Supervisora Demo" };
const technician = { id: 61, displayName: "Técnica Demo", role: "technician", isActive: true } as const;
const summary = { ...basicSummary, supervisor };
const basicDetail = {
  ...basicSummary, description: null, closedAt: null,
  createdAt: "2026-11-23T12:00:00.000Z", updatedAt: "2026-11-23T12:00:00.000Z",
};
const detail: OperationalJobDetail = {
  ...basicDetail, supervisor: { ...supervisor, role: "supervisor", isActive: true }, technicians: [technician],
};
const versionSevenDetail = { ...detail, version: 7 };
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
  const searchedSummary = { ...summary, name: "Instalación OBR_%001" };
  const patch = { version: 1, description: null, name: "Obra norte" };
  const assignments = { version: 2, supervisorId: 51, technicianIds: [] };
  const patched = { ...detail, name: patch.name, version: 2 };
  const reassigned = { ...patched, technicians: [], version: 3 };
  const { api, fetcher } = setup(
    Response.json(page([searchedSummary], 2, 1, 1)), Response.json(detail),
    creationReceipt(),
    Response.json(patched), Response.json(reassigned), Response.json(page([account])),
    Response.json(page([{ ...agendaItem, status: "finalizada" }])),
  );
  const requestSignal = signal();
  await expect(api.listJobs({
    status: "en_proceso", clientId: 41, q: "  OBR_%  ", supervisorId: 51, technicianId: 61,
    from: "2026-11-23", to: "2026-12-04", limit: 1, offset: 1,
  }, "management", requestSignal)).resolves.toEqual(page([searchedSummary], 2, 1, 1));
  await expect(api.getJob(31, "technician", requestSignal)).resolves.toEqual(detail);
  await expect(api.createJob({ ...createInput, jobCode: " OBR-001 ", name: " Instalación " }, key, requestSignal)).resolves.toEqual(detail);
  await expect(api.updateJob(31, { ...patch, description: " " }, requestSignal, detail)).resolves.toEqual(patched);
  await expect(api.replaceAssignments(31, assignments, requestSignal, patched)).resolves.toEqual(reassigned);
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
  ["another name", creationReceipt({ ...detail, name: "Otra obra" })],
  ["a non-null description when omitted", creationReceipt({ ...detail, description: "Otra descripción" })],
  ["another work location", creationReceipt({ ...detail, location: "Talca" })],
  ["another client ID", creationReceipt({ ...detail, client: { ...detail.client, id: 42 } })],
  ["a clientId greater than client.id", creationReceipt({ ...detail, clientId: 42 })],
  ["a clientId less than client.id", creationReceipt({ ...detail, clientId: 40 })],
  ["a string clientId that looks like client.id", creationReceipt({ ...detail, clientId: "41" })],
  ["another start date", creationReceipt({ ...detail, startDate: "2026-11-24" })],
  ["another end date", creationReceipt({ ...detail, endDate: "2026-12-05" })],
  ["another supervisor ID", creationReceipt({ ...detail, supervisor: { ...detail.supervisor, id: 52 } })],
  ["no technicians instead of the submitted technician", creationReceipt({ ...detail, technicians: [] })],
  ["another technician ID", creationReceipt({ ...detail, technicians: [{ ...technician, id: 62 }] })],
  ["duplicate technicianIds", creationReceipt({ ...detail, technicianIds: [61, 61] })],
  ["101 copies of the visible technician ID", creationReceipt({ ...detail, technicianIds: Array(101).fill(61) })],
  ["a version other than one", creationReceipt({ ...detail, version: 8 })],
] as const)("requires creation reconciliation for a receipt with %s", async (_kind, response) => {
  const { api } = setup(response);
  const error = await api.createJob(createInput, key, signal()).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "create").recovery).toBe("retry-same-create");
});

it.each([
  null, "jobs/31", "https://jobs.example.test/api/jobs/31", "/api/jobs/31/", "/api/jobs/31?view=full",
  "/api/jobs/32", "https://jobs.example.test/api/jobs/2147483647/?view=full", "https://[invalid",
])("uses the validated create body even with advisory Location %j", async location => {
  const { api, fetcher } = setup(location === null ? Response.json(detail, { status: 201 }) : creationReceipt(detail, location));
  await expect(api.createJob(createInput, key, signal())).resolves.toStrictEqual(detail);
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each([
  { ...detail, id: "31" },
  { ...detail, jobCode: "OTHER-CODE" },
])("rejects an invalid or unrelated create body even with a parsable conflicting Location (%j)", async body => {
  const { api } = setup(creationReceipt(body, "/api/jobs/32"));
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
  const { api, fetcher } = setup(
    creationReceipt({ ...defaults, technicianIds: [] }),
    creationReceipt({ ...assigned, clientId: createInput.clientId, technicianIds: [62, 61] }, "/api/jobs/32"),
  );
  await expect(api.createJob({ ...createInput, technicianIds: undefined }, key, signal())).resolves.toStrictEqual(defaults);
  await expect(api.createJob({
    ...createInput, jobCode: assigned.jobCode, description: " Instalación eléctrica ", technicianIds: [62, 61],
  }, secondKey, signal())).resolves.toStrictEqual(assigned);
  expect(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key")))
    .toEqual([key.toLowerCase(), secondKey.toLowerCase()]);
});

it("requires creation reconciliation for unexpected technicians when the team was omitted", async () => {
  const { api } = setup(creationReceipt());
  await expect(api.createJob({ ...createInput, technicianIds: undefined }, key, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("preserves fractional timestamps in a creation receipt", async () => {
  const receipt = {
    ...detail, createdAt: "2026-11-23T12:00:00.1Z", updatedAt: "2026-11-23T12:00:00.123456789Z",
  };
  const { api } = setup(creationReceipt(receipt));
  await expect(api.createJob(createInput, key, signal())).resolves.toEqual(receipt);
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
    const error = await api.updateJob(31, { version: 7, ...patch }, signal(), versionSevenDetail).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
    expect(jobError(error, "update").recovery).toBe("refresh-and-review");
  }
});

it("accepts a normalized PATCH receipt with an omitted description retained", async () => {
  const current = { ...versionSevenDetail, description: "Descripción previa" };
  const updated = { ...current, version: 8, name: "Otra obra" };
  const { api } = setup(Response.json(updated));
  await expect(api.updateJob(31, { version: 7, name: " Otra obra " }, signal(), current)).resolves.toEqual(updated);
});

it("requires the full current detail at the type boundary for any PATCH", () => {
  expectTypeOf<Parameters<JobsApi["updateJob"]>>()
    .toEqualTypeOf<[number, UpdateJobInput, AbortSignal, OperationalJobDetail]>();
});

it.each([
  ["client ID", { client: { ...detail.client, id: 42 } }],
  ["description", { description: null }],
  ["location", { location: "Talca" }],
  ["start date", { startDate: "2026-11-24" }],
  ["end date", { endDate: "2026-12-05" }],
  ["job code", { jobCode: "OBR-002" }],
  ["status", { status: "finalizada" }],
  ["creation timestamp", { createdAt: "2026-11-22T12:00:00.000Z" }],
  ["supervisor ID", { supervisor: { ...detail.supervisor, id: 52 } }],
  ["technician ID", { technicians: [{ ...technician, id: 62 }] }],
  ["team size", { technicians: [] }],
] as const)("requires reconciliation when a name-only PATCH changes the stored %s", async (_field, changes) => {
  const current = { ...versionSevenDetail, description: "Descripción previa" };
  const patch = { version: current.version, name: "Otra obra" };
  const receipt = { ...current, ...changes, name: patch.name, version: 8, updatedAt: "2026-11-23T12:05:00.000Z" };
  const { api } = setup(Response.json(receipt));
  const error = await api.updateJob(31, patch, signal(), current).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "update").recovery).toBe("refresh-and-review");
});

it("requires reconciliation when a successful no-op PATCH changes the update timestamp", async () => {
  const current = versionSevenDetail;
  const { api } = setup(Response.json({ ...current, updatedAt: "2026-11-23T12:05:00.000Z" }));
  const error = await api.updateJob(31, { version: current.version, name: current.name }, signal(), current)
    .catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "update").recovery).toBe("refresh-and-review");
});

it("accepts the submitted client change with the next version and the new client's name", async () => {
  const current = versionSevenDetail;
  const updated = { ...current, version: 8, client: { id: 42, name: "Otro cliente" } };
  const { api } = setup(Response.json(updated));
  await expect(api.updateJob(31, { version: current.version, clientId: 42 }, signal(), current)).resolves.toEqual(updated);
});

it("requires a version increment for an effective date-only PATCH", async () => {
  const patch = { version: 7, startDate: "2026-11-24" };
  const updated = { ...detail, startDate: patch.startDate, version: 8 };
  const { api } = setup(Response.json(updated), Response.json({ ...updated, version: 7 }));
  await expect(api.updateJob(31, patch, signal(), versionSevenDetail)).resolves.toEqual(updated);
  await expect(api.updateJob(31, patch, signal(), versionSevenDetail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("requires the current version for a date-only PATCH with no changes", async () => {
  const patch = { version: 7, endDate: detail.endDate };
  const current = { ...detail, version: 7 };
  const { api } = setup(Response.json(current), Response.json({ ...current, version: 8 }));
  await expect(api.updateJob(31, patch, signal(), versionSevenDetail)).resolves.toEqual(current);
  await expect(api.updateJob(31, patch, signal(), versionSevenDetail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["end date", { startDate: "2026-11-24" }, { endDate: "2026-12-05" }],
  ["start date", { endDate: "2026-12-05" }, { startDate: "2026-11-24" }],
] as const)("requires reconciliation when a date-only PATCH changes the unsubmitted %s", async (_field, dates, changed) => {
  const { api } = setup(Response.json({ ...detail, ...dates, ...changed, version: 8 }));
  const error = await api.updateJob(31, { version: 7, ...dates }, signal(), versionSevenDetail).catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "update").recovery).toBe("refresh-and-review");
});

it.each([
  ["a stale version", {}, 7],
  ["a changed unsubmitted end date", { endDate: "2026-12-05" }, 8],
] as const)("rejects a mixed PATCH receipt with %s", async (_kind, changes, version) => {
  const patch = { version: 7, name: "Otra obra", startDate: "2026-11-24" };
  const { api } = setup(Response.json({ ...detail, ...patch, ...changes, version }));
  await expect(api.updateJob(31, patch, signal(), versionSevenDetail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("accepts a mixed PATCH receipt with the next version and the merged date interval", async () => {
  const patch = { version: 7, name: "Otra obra", startDate: "2026-11-24" };
  const updated = { ...detail, ...patch, version: 8 };
  const { api } = setup(Response.json(updated));
  await expect(api.updateJob(31, patch, signal(), versionSevenDetail)).resolves.toEqual(updated);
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
  const pending = method === "PATCH" ? api.updateJob(31, { version: 7, name: detail.name }, signal(), versionSevenDetail)
    : api.replaceAssignments(31, { version: 7, supervisorId: 51, technicianIds: [61] }, signal(), versionSevenDetail);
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
  const error = await api.replaceAssignments(31, { ...team, technicianIds: [...team.technicianIds], version: 1 }, signal(), detail)
    .catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
  expect(jobError(error, "update").recovery).toBe("refresh-and-review");
});

it("accepts current-version no-op edits and matches assignment IDs independently of request order", async () => {
  const current = { ...detail, version: 7, technicians: [technician, { ...technician, id: 62 }] };
  const { api } = setup(Response.json(current), Response.json(current));
  await expect(api.updateJob(31, { version: 7, name: current.name }, signal(), current)).resolves.toEqual(current);
  await expect(api.replaceAssignments(31, { version: 7, supervisorId: 51, technicianIds: [62, 61] }, signal(), current)).resolves.toEqual(current);
});

it("rejects protected mutation fields and missing agenda status before transport", async () => {
  const { api, fetcher } = setup();
  const create = { ...createInput, budgetId: 10 };
  const assignments = { version: 1, supervisorId: 51, technicianIds: [], name: "Obra" };
  for (const request of [
    api.createJob(create, key, signal()),
    api.replaceAssignments(31, assignments, signal(), detail),
  ]) {
    await expect(request).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  }
  await expect(api.listAgenda({} as AgendaFilters, signal())).rejects.toMatchObject({
    code: "VALIDATION_FAILED", feedback: { fields: { "query.status": "Completa este campo." } },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([{ status: "finalizada" }, { jobCode: "NEW" }])("rejects a PATCH containing the forbidden field %j", async forbidden => {
  const { api, fetcher } = setup(Response.json(detail));
  await expect(api.updateJob(31, { version: 1, name: "Obra", ...forbidden }, signal(), detail)).rejects.toMatchObject({
    code: "VALIDATION_FAILED", feedback: { fields: { body: "La solicitud contiene campos no permitidos. Actualiza la página." } },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it("keeps invalid local IDs distinct from a job missing on the server", async () => {
  const { api, fetcher } = setup(Response.json({ code: "NOT_FOUND" }, { status: 404 }));
  for (const request of [
    api.getJob(0, "reader", signal()), api.updateJob(-1, { version: 1, name: "Obra" }, signal(), detail),
    api.replaceAssignments(2147483648, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), detail),
  ]) {
    await expect(request).rejects.toMatchObject({ code: "INVALID_JOB_ID", status: undefined, feedback: { recovery: "return-to-list" } });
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
  const response = new Response(new ReadableStream(), { status: 401 });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
  const api = createJobsApi({ fetcher, timeoutMs: 100 });
  const listener = vi.fn();
  window.addEventListener("omega:session-required", listener);
  try {
    const result = api.getJob(31, "reader", controller.signal).catch((failure: unknown) => failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(response.body?.locked).toBe(true);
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
  updateJob: (api, signal) => api.updateJob(31, { version: 7, name: "Obra norte" }, signal, versionSevenDetail),
  replaceAssignments: (api, signal) => api.replaceAssignments(31, { version: 7, supervisorId: 51, technicianIds: [] }, signal, versionSevenDetail),
  getJob: (api, signal) => api.getJob(31, "reader", signal),
  listJobs: (api, signal) => api.listJobs({ status: "en_proceso" }, "reader", signal),
  listAssignableAccounts: (api, signal) => api.listAssignableAccounts({ role: "supervisor" }, signal),
  listAgenda: (api, signal) => api.listAgenda({ status: "en_proceso" }, signal),
} satisfies Record<keyof JobsApi, (api: JobsApi, signal: AbortSignal) => Promise<unknown>>;

const successResponses = {
  createJob: () => creationReceipt(),
  updateJob: () => Response.json({ ...detail, version: 8, name: "Obra norte" }),
  replaceAssignments: () => Response.json({ ...detail, version: 8, technicians: [] }),
  getJob: () => Response.json(basicDetail),
  listJobs: () => Response.json(page([basicSummary])),
  listAssignableAccounts: () => Response.json(page([{ ...supervisor, role: "supervisor" }])),
  listAgenda: () => Response.json(page([agendaItem])),
} satisfies Record<keyof JobsApi, () => Response>;

for (const operation of Object.keys(protectedRequests) as (keyof JobsApi)[]) {
  const run = protectedRequests[operation];
  const feedbackOperation = operation === "createJob" ? "create"
    : operation === "updateJob" || operation === "replaceAssignments" ? "update"
      : operation === "getJob" ? "read" : "query";
  const recovery = feedbackOperation === "create" ? "retry-same-create"
    : feedbackOperation === "update" ? "refresh-and-review" : "retry";

  it(`rejects a pre-aborted deadline on ${operation} without starting transport`, async () => {
    const { api, fetcher } = setup();
    const reason = new DOMException("Deadline before request", "TimeoutError");
    const pending = run(api, AbortSignal.abort(reason));
    if (feedbackOperation === "create" || feedbackOperation === "update") {
      await expect(pending).rejects.toMatchObject({ code: "WRITE_NOT_SENT", feedback: {
        message: "No se envió la solicitud. Puedes volver a intentarlo.", fields: {}, recovery: "retry",
      } });
    } else {
      await expect(pending).rejects.toBe(reason);
      expect(jobError(reason, feedbackOperation).recovery).toBe("retry");
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["caller deadline", "transport deadline", "navigation"] as const)(
    `handles %s during a pending successful ${operation} body`, async interruption => {
      vi.useFakeTimers();
      const caller = new AbortController();
      const reason = new DOMException("Caller deadline", "TimeoutError");
      const { status, headers } = successResponses[operation]();
      const stream = new ReadableStream();
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream, { status, headers }));
      try {
        const pending = run(createJobsApi({ fetcher, timeoutMs: 100 }), caller.signal).catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(0);
        expect(stream.locked).toBe(true);
        if (interruption === "transport deadline") await vi.advanceTimersByTimeAsync(100);
        else caller.abort(interruption === "caller deadline" ? reason : "navigation");
        const error = await pending;
        if (interruption === "caller deadline") expect(error).toBe(reason);
        else if (interruption === "transport deadline") expect(error).toMatchObject({ code: "TIMEOUT" });
        else expect(error).toMatchObject({ name: "AbortError" });
        expect(jobError(error, feedbackOperation).recovery).toBe(interruption === "navigation" ? "cancelled" : recovery);
        expect(fetcher).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
      } finally { vi.useRealTimers(); }
    },
  );

  it(`rejects an unexpected successful status on ${operation} despite a valid receipt`, async () => {
    const documented = successResponses[operation]();
    const response = new Response(documented.body, {
      status: operation === "createJob" ? 200 : 201, headers: documented.headers,
    });
    const { api, fetcher } = setup(response);
    const error = await run(api, signal()).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "INVALID_RESPONSE" });
    expect(jobError(error, feedbackOperation).recovery).toBe(recovery);
    expect(fetcher).toHaveBeenCalledOnce();
  });
}

it("lets the first completed 401 cancel another request without dispatching expiry twice", async () => {
  const second = new AbortController();
  let release!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  const api = createJobsApi({ fetcher });
  const expire = vi.fn(() => second.abort("session expired"));
  window.addEventListener("omega:session-required", expire);
  try {
    const slow = api.listAgenda({ status: "en_proceso" }, second.signal).catch((error: unknown) => error);
    await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ code: "SESSION_REQUIRED", status: 401 });
    expect(second.signal.aborted).toBe(true);
    release(new Response("<html>Late unauthorized response</html>", { status: 401 }));
    expect(await slow).toMatchObject({ name: "AbortError" });
    expect(expire).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { window.removeEventListener("omega:session-required", expire); }
});

for (const [operation, run] of Object.entries(protectedRequests)) {
  it.each(["caller deadline", "navigation cancel"])(`handles a pending 401 body for ${operation} after a %s`, async interruption => {
    const controller = new AbortController();
    const deadline = interruption === "caller deadline";
    const requestSignal = deadline ? AbortSignal.timeout(10) : controller.signal;
    const stream = new ReadableStream({
      pull: () => { if (!deadline) controller.abort("navigation"); },
    }, { highWaterMark: 0 });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream, { status: 401 }));
    const listener = vi.fn();
    window.addEventListener("omega:session-required", listener);
    try {
      const pending = run(createJobsApi({ fetcher }), requestSignal);
      if (deadline) {
        await expect(pending).rejects.toMatchObject({ code: "HTTP_401", status: 401 });
        await pending.then(undefined, error => expect(jobError(error, "read")).toEqual({
          message: "Tu sesión terminó. Inicia sesión de nuevo para continuar.", fields: {}, recovery: "sign-in",
        }));
        expect(listener).toHaveBeenCalledOnce();
      } else {
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
        expect(listener).not.toHaveBeenCalled();
      }
      expect(stream.locked).toBe(false);
      expect(requestSignal.aborted).toBe(true);
    } finally { window.removeEventListener("omega:session-required", listener); }
  });
}

it.each([
  ["listJobs", "query"], ["getJob", "read"], ["listAgenda", "query"], ["listAssignableAccounts", "query"],
] as const)("distinguishes a caller deadline from navigation cancellation for %s", async (operation, feedbackOperation) => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  }));
  const api = createJobsApi({ fetcher });
  const run = protectedRequests[operation];
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    const deadline = AbortSignal.timeout(10);
    const timedOut = run(api, deadline);
    await expect(timedOut).rejects.toMatchObject({ name: "TimeoutError" });
    await timedOut.then(undefined, error => expect(jobError(error, feedbackOperation)).toEqual({
      message: "Omega tardó demasiado en responder. Vuelve a intentarlo.", fields: {}, recovery: "retry",
    }));
    const controller = new AbortController();
    const pending = run(api, controller.signal);
    controller.abort("navigation");
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await pending.then(undefined, error => expect(jobError(error, feedbackOperation))
      .toEqual({ message: "", fields: {}, recovery: "cancelled" }));
    expect(expire).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { window.removeEventListener("omega:session-required", expire); }
});

it.each([400, 403, 409])("keeps a received HTTP %s rejection when its create response body stalls", async status => {
  vi.useFakeTimers();
  const response = new Response(new ReadableStream(), { status });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
  try {
    const api = createJobsApi({ fetcher, timeoutMs: 100 });
    const rejected = vi.fn();
    const fulfilled = vi.fn();
    const pending = api.createJob(createInput, key, signal()).then(fulfilled, rejected);
    await vi.advanceTimersByTimeAsync(100);
    await pending;
    expect(response.body?.locked).toBe(false);
    expect(fulfilled).not.toHaveBeenCalled();
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status, code: `HTTP_${status}` }));
    const [[error]] = rejected.mock.calls;
    expect(jobError(error, "create")).toEqual({
      message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
    });
  } finally { vi.useRealTimers(); }
});

it.each([400, 403, 409, 413, 415])("uses generic rejection feedback when a caller deadline interrupts a create HTTP %s body", async status => {
  const response = new Response(new ReadableStream(), { status });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
  const deadline = AbortSignal.timeout(10);
  const pending = createJobsApi({ fetcher }).createJob(createInput, key, deadline);
  const rejected = vi.fn();
  const fulfilled = vi.fn();
  await pending.then(fulfilled, rejected);
  expect(fulfilled).not.toHaveBeenCalled();
  expect(rejected).toHaveBeenCalledOnce();
  const [[error]] = rejected.mock.calls;
  expect(response.body?.locked).toBe(false);
  expect(deadline.aborted).toBe(true);
  expect(error).toMatchObject({ status, code: `HTTP_${status}` });
  expect(jobError(error, "create")).toEqual({
    message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
  });
});

it("requires same-key create recovery after a transport timeout before headers", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  }));
  try {
    const api = createJobsApi({ fetcher, timeoutMs: 100 });
    const rejected = vi.fn();
    const pending = api.createJob(createInput, key, signal()).then(() => expect.unreachable("Expected a write timeout"), rejected);
    await vi.advanceTimersByTimeAsync(100);
    await pending;
    expect(fetcher).toHaveBeenCalledOnce();
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "TIMEOUT", status: undefined }));
    const error: unknown = rejected.mock.calls[0][0];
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
  const caller = new AbortController();
  const deadline = caller.signal;
  const reason = new DOMException("Caller deadline", "TimeoutError");
  const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  }));
  const api = createJobsApi({ fetcher });
  const pending = method === "POST" ? api.createJob(createInput, key, deadline)
    : method === "PATCH" ? api.updateJob(31, { version: 7, name: "Obra norte" }, deadline, versionSevenDetail)
      : api.replaceAssignments(31, { version: 7, supervisorId: 51, technicianIds: [] }, deadline, versionSevenDetail);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.any(URL), expect.objectContaining({ method }));
  caller.abort(reason);
  await expect(pending).rejects.toBe(reason);
  const feedback = jobError(deadline.reason, method === "POST" ? "create" : "update");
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

it("offers retry for a pre-aborted create with a custom reason", async () => {
  const { api, fetcher } = setup();
  const controller = new AbortController();
  controller.abort("navigation");
  const pending = api.createJob(createInput, key, controller.signal);
  await expect(pending).rejects.toMatchObject({
    code: "WRITE_NOT_SENT",
    feedback: { message: "No se envió la solicitud. Puedes volver a intentarlo.", fields: {}, recovery: "retry" },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["GET", "POST", "PATCH"] as const)("uses generic feedback for an unknown 400 on %s", async method => {
  const { api, fetcher } = setup(Response.json({ code: "FUTURE_CODE", message: "private server text" }, { status: 400 }));
  const operation = method === "POST" ? "create" : method === "PATCH" ? "update" : "read";
  const request = method === "POST" ? api.createJob(createInput, key, signal())
    : method === "PATCH" ? api.updateJob(31, { version: 1, name: "Obra" }, signal(), detail) : api.getJob(31, "reader", signal());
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
    : method === "PATCH" ? api.updateJob(31, { version: 1, clientId: 42 }, signal(), detail)
      : api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), detail);
  const rejected = vi.fn();
  const fulfilled = vi.fn();
  await request.then(fulfilled, rejected);
  expect(fulfilled).not.toHaveBeenCalled();
  expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code, status: 409, message }));
  const error: unknown = rejected.mock.calls[0][0];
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
  const creation = await api.createJob(createInput, key, signal()).then(() => expect.unreachable("Expected a create rejection"), (error: unknown) => error);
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
    api.updateJob(31, { version: 1, name: "Obra" }, signal(), detail),
    api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), detail),
  ]) {
    const error = await request.then(() => expect.unreachable("Expected an update rejection"), (failure: unknown) => failure);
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

const mixedRegisterItems = [
  basicSummary,
  { ...basicSummary, id: 32, jobCode: "OBR-002" },
  { ...basicSummary, id: 9, jobCode: "OBR-003", startDate: "2026-11-24" },
  { ...basicSummary, id: 1, jobCode: "OBR-004", startDate: "2026-11-01", status: "finalizada" },
  { ...basicSummary, id: 2, jobCode: "OBR-005", startDate: "2026-11-01", status: "finalizada" },
  { ...basicSummary, id: 3, jobCode: "OBR-006", startDate: "2026-11-02", status: "finalizada" },
] as const;
const sameDateOpen = mixedRegisterItems[1];
const sameDateFinished = { ...mixedRegisterItems[3], startDate: sameDateOpen.startDate };
const olderOpen = { ...basicSummary, id: 1 };
const newerFinished = { ...basicSummary, id: 32, jobCode: "OBR-002", startDate: "2026-11-24", status: "finalizada" } as const;

it.each([
  ["open job 32 before finished job 1 on the same date", [sameDateOpen, sameDateFinished]],
  ["older open job 1 before newer finished job 32", [olderOpen, newerFinished]],
] as const)("accepts %s in register order", async (_case, items) => {
  const result = page([...items]);
  const { api } = setup(Response.json(result));
  await expect(api.listJobs({}, "reader", signal())).resolves.toStrictEqual(result);
});

it("requests both register status buckets once, preserving bucket, date and ID order", async () => {
  const result = page([...mixedRegisterItems], 7, 6, 1);
  const { api, fetcher } = setup(Response.json(result));
  const filters: JobFilters = { clientId: 41, from: "2026-12-04", to: "2026-12-04", limit: 6, offset: 1 };
  const pending = api.listJobs(filters, "finance", signal());
  filters.status = "en_proceso";
  await expect(pending).resolves.toStrictEqual(result);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(new URL(String(fetcher.mock.calls[0][0])).search)
    .toBe("?clientId=41&from=2026-12-04&to=2026-12-04&limit=6&offset=1");
});

it.each([
  ["a closed-only page", [mixedRegisterItems[3]], 2],
  ["an empty page past the end", [], 1],
] as const)("accepts %s when register status is undefined", async (_case, items, total) => {
  const result = page([...items], total, 1, 1);
  const { api, fetcher } = setup(Response.json(result));
  await expect(api.listJobs({ status: undefined, limit: 1, offset: 1 }, "reader", signal())).resolves.toStrictEqual(result);
  expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.has("status")).toBe(false);
});

it.each([
  ["a finished job before an open job despite increasing dates", [mixedRegisterItems[3], mixedRegisterItems[0]]],
  ["finished job 1 before open job 32 on the same date", [sameDateFinished, sameDateOpen]],
  ["newer finished job 32 before older open job 1", [newerFinished, olderOpen]],
  ["open job 32 before open job 31 on the same date", [sameDateOpen, mixedRegisterItems[0]]],
  ["descending dates within the finished bucket", [mixedRegisterItems[0], mixedRegisterItems[5], mixedRegisterItems[3]]],
  ["descending IDs on the same date within the finished bucket", [mixedRegisterItems[0], mixedRegisterItems[4], mixedRegisterItems[3]]],
  ["an unknown status", [mixedRegisterItems[0], { ...mixedRegisterItems[3], status: "pending" }]],
  ["a wrong client ID on a finished job", [mixedRegisterItems[0], { ...mixedRegisterItems[3], client: { ...agendaItem.client, id: 42 } }]],
  ["a finished job outside the date interval", [mixedRegisterItems[0], { ...mixedRegisterItems[3], endDate: "2026-11-30" }]],
  ["a repeated ID across buckets", [mixedRegisterItems[0], { ...mixedRegisterItems[3], id: basicSummary.id }]],
  ["a repeated code across buckets", [mixedRegisterItems[0], { ...mixedRegisterItems[3], jobCode: basicSummary.jobCode }]],
] as const)("rejects a register page without a status filter containing %s", async (_case, items) => {
  const { api } = setup(Response.json(page([...items])));
  await expect(api.listJobs({ clientId: 41, from: "2026-12-01" }, "reader", signal()))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["en_proceso", "finalizada"] as const)("rejects a mixed page when the register explicitly requests %s", async status => {
  const { api } = setup(Response.json(page([mixedRegisterItems[0], mixedRegisterItems[3]])));
  await expect(api.listJobs({ status }, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["missing", {}], ["null", { budget: null }], ["object", { budget: { amount: 100 } }], ["number", { budget: 100 }],
] as const)("discards %s budget on summary, basic detail and create receipts", async (_case, budget) => {
  const { api } = setup(
    Response.json(page([{ ...basicSummary, ...budget }])),
    Response.json({ ...basicDetail, ...budget }),
    creationReceipt({ ...detail, ...budget }),
  );
  await expect(api.listJobs({}, "reader", signal())).resolves.toStrictEqual(page([basicSummary]));
  await expect(api.getJob(31, "finance", signal())).resolves.toStrictEqual(basicDetail);
  await expect(api.createJob(createInput, key, signal())).resolves.toStrictEqual(detail);
});

it("projects only known fields from every jobs response shape and nested identity", async () => {
  const client = { ...agendaItem.client, partyId: 9, futureClientField: true };
  const account = { ...supervisor, role: "supervisor" };
  const responseDetail = {
    ...detail, client, futureDetailField: {}, supervisor: { ...detail.supervisor, futureAssignmentField: true },
    technicians: [{ ...technician, futureAssignmentField: true }],
  };
  const { api } = setup(
    Response.json({ ...page([{ ...summary, client, futureSummaryField: true, supervisor: { ...supervisor, futureIdentityField: true } }]), cursor: "next" }),
    Response.json(responseDetail),
    Response.json({ ...page([{ ...agendaItem, client, futureAgendaField: true }]), cursor: null }),
    Response.json({ ...page([{ ...account, futureLookupField: true }]), cursor: null }),
    creationReceipt(responseDetail),
  );
  await expect(api.listJobs({}, "management", signal())).resolves.toStrictEqual(page([summary]));
  await expect(api.getJob(31, "management", signal())).resolves.toStrictEqual(detail);
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).resolves.toStrictEqual(page([agendaItem]));
  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).resolves.toStrictEqual(page([account]));
  await expect(api.createJob(createInput, key, signal())).resolves.toStrictEqual(detail);
});

it("ignores additive fixture aliases, backend names and page envelope extras", async () => {
  const closed = { ...basicDetail, status: "finalizada", closedAt: "2026-12-05T15:00:00Z" };
  const client = { ...closed.client, contactEmail: "demo@example.test", contactPhone: "+560000000" };
  const account = { ...supervisor, role: "supervisor" };
  const { api } = setup(
    Response.json({ ...closed, client, supervisorUsername: "demo", closer: supervisor }),
    Response.json(page([{ ...agendaItem, technicianUsernames: ["demo"], hourlyRate: "85000.00000" }])),
    Response.json(page([{ ...account, usernameKey: "demo" }])),
    Response.json({ ...page([]), realCost: {} }),
    Response.json({ ...page([]), technicianIds: [61] }),
  );
  await expect(api.getJob(31, "reader", signal())).resolves.toStrictEqual(closed);
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).resolves.toStrictEqual(page([agendaItem]));
  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).resolves.toStrictEqual(page([account]));
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).resolves.toStrictEqual(page([]));
  await expect(api.listJobs({}, "reader", signal())).resolves.toStrictEqual(page([]));
});

it.each([
  { supervisor: null }, { description: null }, { description: "Detalle de obra" },
  { closedAt: null }, { closedAt: "2026-12-05T15:00:00Z" },
])("rejects forbidden register and agenda fields, even when null (%j)", async forbidden => {
  const closed = { ...mixedRegisterItems[3], ...forbidden, futureField: true };
  const { api } = setup(
    Response.json(page([basicSummary, closed])),
    Response.json(page([{ ...agendaItem, ...forbidden, futureField: true }])),
  );
  await expect(api.listJobs({}, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["management", "description", "Detalle de obra"], ["management", "closedAt", null],
  ["supervisor", "description", "Detalle de obra"], ["supervisor", "closedAt", null],
] as const)("rejects a %s register item containing detail-only %s", async (role, field, value) => {
  const { api } = setup(Response.json(page([{ ...summary, [field]: value }])));
  await expect(api.listJobs({}, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["email", "phone", "username", "password", "passwordHash", "assignmentHistory"] as const)("rejects known private identity field %s instead of silently dropping it", async field => {
  const pii = { [field]: null, futureField: true };
  const account = { ...supervisor, role: "supervisor" };
  const { api } = setup(
    Response.json(page([{ ...summary, supervisor: { ...supervisor, ...pii } }])),
    Response.json({ ...detail, supervisor: { ...detail.supervisor, ...pii } }),
    Response.json({ ...detail, technicians: [{ ...technician, ...pii }] }),
    Response.json(page([{ ...agendaItem, client: { ...agendaItem.client, ...pii } }])),
    Response.json(page([{ ...account, ...pii }])),
  );
  await expect(api.listJobs({}, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "technician", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["username", "email", "phone", "password", "passwordHash", "assignmentHistory"] as const)("rejects private job field %s on each job shape", async field => {
  const extra = { [field]: null };
  const { api } = setup(
    Response.json({ ...basicDetail, ...extra }),
    Response.json({ ...detail, ...extra }),
    Response.json(page([{ ...basicSummary, ...extra }])),
    Response.json(page([{ ...summary, ...extra }])),
    Response.json(page([{ ...agendaItem, ...extra }])),
  );
  await expect(api.getJob(31, "finance", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({}, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({}, "supervisor", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["management", "supervisor"] as const)("rejects a summary supervisor carrying only the extra role field for %s", async role => {
  const { api } = setup(Response.json(page([{ ...summary, supervisor: { ...supervisor, role: "supervisor" } }])));
  await expect(api.listJobs({}, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

const supervisorIds = [
  ["supervisorId", 51], ["supervisorIds", [51]],
  ["supervisorAccountId", 2147483647], ["supervisorAccountIds", [1]],
] as const;
const otherTeamFields = [
  ["technicians", []], ["technicianId", 61], ["technicianIds", [61]], ["technicianAccountId", 1],
  ["technicianAccountIds", [2147483647]],
  ["accountId", 51], ["accountIds", [51, 61]], ["assignmentId", 1], ["assignmentIds", [1, 2147483647]],
  ["assigneeId", 61], ["assigneeIds", [61]],
] as const;

it.each([...supervisorIds, ...otherTeamFields])("rejects a single %s in each projection that hides the team", async (field, value) => {
  const extra = { [field]: value };
  const { api } = setup(
    ...["finance", "reader"].map(() => Response.json({ ...basicDetail, ...extra })),
    ...["finance", "reader", "technician"].map(() => Response.json(page([{ ...basicSummary, ...extra }]))),
    Response.json(page([{ ...agendaItem, ...extra }])),
  );
  for (const role of ["finance", "reader"] as const) {
    await expect(api.getJob(31, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  }
  for (const role of ["finance", "reader", "technician"] as const) {
    await expect(api.listJobs({}, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  }
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(otherTeamFields)("rejects %s in both supervisor-bearing summary roles", async (field, value) => {
  for (const role of ["management", "supervisor"] as const) {
    const { api } = setup(Response.json(page([{ ...summary, [field]: value }])));
    await expect(api.listJobs({}, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  }
});

it.each([
  ["supervisorId", supervisor.id], ["supervisorIds", [supervisor.id]],
  ["supervisorAccountId", supervisor.id], ["supervisorAccountIds", [supervisor.id]],
] as const)("discards agreeing %s on register and detail", async (field, value) => {
  const { api } = setup(
    Response.json(page([{ ...summary, [field]: value }])),
    Response.json({ ...detail, [field]: value }),
  );
  await expect(api.listJobs({}, "management", signal())).resolves.toStrictEqual(page([summary]));
  await expect(api.getJob(31, "management", signal())).resolves.toStrictEqual(detail);
});

it.each([
  ["supervisorId", 52], ["supervisorIds", [52]],
  ["supervisorAccountId", 52], ["supervisorAccountIds", [51, 52]],
  ["supervisorId", null], ["supervisorId", "51"], ["supervisorId", [51]], ["supervisorIds", 51],
] as const)("rejects inconsistent supervisor alias %s (%j) on register and detail", async (field, value) => {
  const { api } = setup(
    Response.json(page([{ ...summary, [field]: value }])),
    Response.json({ ...detail, [field]: value }),
  );
  await expect(api.listJobs({}, "supervisor", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["technicianId", 61, [technician]], ["technicianAccountId", 61, [technician]],
  ["technicianIds", [], []],
  ["technicianIds", [2147483647, 61, 1], [{ ...technician, id: 1 }, technician, { ...technician, id: 2147483647 }]],
  ["technicianAccountIds", [61], [technician]],
] as const)("discards matching %s (%j) on detail regardless of alias order", async (field, value, technicians) => {
  const current = { ...detail, technicians };
  const { api } = setup(Response.json({ ...current, [field]: value }));
  await expect(api.getJob(31, "management", signal())).resolves.toStrictEqual(current);
});

it.each([
  ["technicianId", 62], ["technicianAccountId", 62], ["technicianAccountIds", [62]],
  ["technicianIds", []], ["technicianIds", [62]], ["technicianIds", [61, 62]],
  ["technicianIds", ["61"]], ["technicianIds", 61], ["technicianIds", null], ["technicianId", [61]],
  ["technicianIds", [2147483648]], ["technicianIds", [61, 61]],
  ["technicianIds", Array(101).fill(61)],
] as const)("rejects inconsistent technician alias %s (%j) on detail", async (field, value) => {
  const { api } = setup(Response.json({ ...detail, [field]: value }));
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["supervisor", "supervisorId", 52], ["supervisor", "technicianIds", [62]],
  ["technician", "supervisorId", 52], ["technician", "technicianIds", [62]],
] as const)("rejects %s detail with conflicting %s", async (role, field, value) => {
  const { api } = setup(Response.json({ ...detail, [field]: value }));
  await expect(api.getJob(31, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["supervisor", "technician"] as const)("discards agreeing assignment IDs on %s detail", async role => {
  const { api } = setup(Response.json({ ...detail, supervisorId: 51, technicianIds: [61] }));
  await expect(api.getJob(31, role, signal())).resolves.toStrictEqual(detail);
});

const twoTechnicians = [technician, { ...technician, id: 62 }];
it.each([
  ["duplicate IDs at the right length", twoTechnicians, [61, 61]],
  ["a partial match of a two-person team", twoTechnicians, [61, 63]],
  ["an ID for an empty team", [], [61]],
] as const)("rejects technicianIds on detail with %s", async (_kind, technicians, technicianIds) => {
  const { api } = setup(Response.json({ ...detail, technicians, technicianIds }));
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([1, 41, 2147483647])("discards clientId %i when it agrees with client.id on reads", async clientId => {
  const client = { ...agendaItem.client, id: clientId };
  const { api } = setup(
    Response.json({ ...basicDetail, client, clientId }),
    Response.json(page([{ ...summary, client, clientId }])),
    Response.json(page([{ ...basicSummary, client, clientId }])),
    Response.json(page([{ ...agendaItem, client, clientId }])),
  );
  await expect(api.getJob(31, "reader", signal())).resolves.toStrictEqual({ ...basicDetail, client });
  await expect(api.listJobs({}, "management", signal())).resolves.toStrictEqual(page([{ ...summary, client }]));
  await expect(api.listJobs({}, "reader", signal())).resolves.toStrictEqual(page([{ ...basicSummary, client }]));
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).resolves.toStrictEqual(page([{ ...agendaItem, client }]));
});

it.each([40, 42, "41", null, 0, 41.5, 2147483648])("rejects conflicting or invalid clientId %j on reads", async clientId => {
  const { api } = setup(
    Response.json({ ...detail, clientId }),
    Response.json(page([{ ...summary, clientId }])),
    Response.json(page([{ ...basicSummary, clientId }])),
    Response.json(page([{ ...agendaItem, clientId }])),
  );
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({}, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({}, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("checks every assignment alias even after an earlier alias agrees", async () => {
  const supervisorAliases = { supervisorId: 51, supervisorAccountId: 52 };
  const { api } = setup(
    Response.json(page([{ ...summary, ...supervisorAliases }])),
    Response.json({ ...detail, ...supervisorAliases }),
    Response.json({ ...detail, technicianId: 61, technicianIds: [62] }),
  );
  await expect(api.listJobs({}, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("discards null unassignedAt from current detail and register assignments", async () => {
  const { api } = setup(
    Response.json({
      ...detail, supervisor: { ...detail.supervisor, unassignedAt: null },
      technicians: [{ ...technician, unassignedAt: null }],
    }),
    Response.json(page([{ ...summary, supervisor: { ...supervisor, unassignedAt: null } }])),
  );
  await expect(api.getJob(31, "technician", signal())).resolves.toStrictEqual(detail);
  await expect(api.listJobs({}, "supervisor", signal())).resolves.toStrictEqual(page([summary]));
});

it.each(["2026-11-23T12:00:00Z", "", false, 0, {}])("rejects non-null unassignedAt %j on each current assignment", async unassignedAt => {
  const { api } = setup(
    Response.json({ ...detail, supervisor: { ...detail.supervisor, unassignedAt } }),
    Response.json({ ...detail, technicians: [{ ...technician, unassignedAt }] }),
    Response.json(page([{ ...summary, supervisor: { ...supervisor, unassignedAt } }])),
  );
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "technician", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({}, "supervisor", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["supervisorIdBefore", 1], ["supervisorIdAfter", 51], ["addedTechnicianIds", [61]], ["removedTechnicianIds", [61]],
] as const)("rejects historical assignment field %s even when the current team is visible", async (field, value) => {
  const extra = { [field]: value };
  const { api } = setup(
    Response.json({ ...detail, ...extra }),
    Response.json(page([{ ...summary, ...extra }])),
    Response.json(page([{ ...agendaItem, ...extra }])),
  );
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({}, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["snapshot", { schemaVersion: 1, realCost: "85000.00000" }],
  ["closureSnapshot", { schemaVersion: 1 }], ["closure", null],
  ["closedBy", { id: 51, displayName: "Supervisora Demo" }],
  ["sheetFacts", { approvedSignedCount: 1, pendingCount: 0, observedCount: 0 }],
  ["costs", {}], ["currency", "CLP"], ["materials", { amount: "85000.00000" }],
  ["labor", { amount: "0.00000" }], ["realCost", { amount: null, partial: true, knownAmount: "85000.00000" }],
  ["estimatedMargin", { status: "unavailable", amount: null }], ["collected", { status: "available", amount: "0.00" }],
] as const)("rejects D12 field %s without turning a failed read into an empty page", async (field, value) => {
  const extra = { [field]: value };
  const { api } = setup(
    Response.json({ ...basicDetail, status: "finalizada", closedAt: "2026-12-05T15:00:00Z", ...extra }),
    Response.json(page([{ ...agendaItem, ...extra }])),
    Response.json(page([{ ...summary, ...extra }])),
  );
  await expect(api.getJob(31, "finance", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  const agenda = api.listAgenda({ status: "en_proceso" }, signal());
  await expect(agenda).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await agenda.catch(error => expect(jobError(error, "read")).toMatchObject({ recovery: "retry", fields: {} }));
  await expect(api.listJobs({}, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["finance", basicSummary], ["reader", basicSummary], ["management", summary],
  ["supervisor", summary], ["technician", basicSummary],
] as const)("discards valid register timestamps together or alone for %s", async (role, item) => {
  const next = { ...item, id: 32, jobCode: "OBR-002" };
  const earliest = "0001-01-01T00:00:00Z";
  const latest = "9999-12-31T23:59:59.999999999Z";
  const expected = page([item, next]);
  const { api } = setup(
    Response.json(page([{ ...item, createdAt: earliest, updatedAt: earliest }, { ...next, createdAt: latest, updatedAt: latest }])),
    Response.json(page([{ ...item, createdAt: earliest }, { ...next, createdAt: latest }])),
    Response.json(page([{ ...item, updatedAt: earliest }, { ...next, updatedAt: latest }])),
  );
  await expect(api.listJobs({}, role, signal())).resolves.toStrictEqual(expected);
  await expect(api.listJobs({}, role, signal())).resolves.toStrictEqual(expected);
  await expect(api.listJobs({}, role, signal())).resolves.toStrictEqual(expected);
});

it("rejects a closure snapshot on operational detail", async () => {
  const { api } = setup(Response.json({
    ...detail, status: "finalizada", closedAt: "2026-12-05T15:00:00Z", snapshot: { schemaVersion: 1 },
  }));
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

for (const field of ["createdAt", "updatedAt"] as const) {
  it.each([null, 1, "2026-02-29T00:00:00Z", "2026-11-23T12:00:00+00:00", "0000-01-01T00:00:00Z"])(
    `rejects the entire register and agenda pages when the final item has invalid ${field} %j`, async value => {
      const nextAgendaItem = { ...agendaItem, id: 32, jobCode: "OBR-002" };
      const { api } = setup(
        Response.json(page([basicSummary, { ...sameDateOpen, [field]: value }])),
        Response.json(page([summary, { ...sameDateOpen, supervisor, [field]: value }])),
        Response.json(page([agendaItem, { ...nextAgendaItem, [field]: value }])),
      );
      await expect(api.listJobs({}, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      await expect(api.listJobs({}, "supervisor", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    });
}

it.each([
  { createdAt: basicDetail.createdAt, updatedAt: null },
  { createdAt: "invalid", updatedAt: basicDetail.updatedAt },
  { createdAt: "invalid", version: 1 },
  { createdAt: basicDetail.createdAt, version: "1" },
])("rejects the whole register and agenda pages with mixed valid and invalid metadata %j", async metadata => {
  const next = { ...agendaItem, id: 32, jobCode: "OBR-002" };
  const { api } = setup(
    Response.json(page([basicSummary, { ...next, version: 1, ...metadata }])),
    Response.json(page([summary, { ...next, supervisor, version: 1, ...metadata }])),
    Response.json(page([agendaItem, { ...next, ...metadata }])),
  );
  await expect(api.listJobs({}, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({}, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  { createdAt: "0001-01-01T00:00:00Z" },
  { updatedAt: "9999-12-31T23:59:59.999999999Z" },
  { version: 1 }, { version: 2147483647 },
  { createdAt: basicDetail.createdAt, updatedAt: basicDetail.updatedAt, version: 1 },
])("discards valid agenda metadata %j", async metadata => {
  const { api } = setup(Response.json(page([{ ...agendaItem, ...metadata }])));
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).resolves.toStrictEqual(page([agendaItem]));
});

it.each([null, "1", 0, -1, 1.5, 2147483648])("rejects an invalid agenda version %j", async version => {
  const { api } = setup(Response.json(page([{ ...agendaItem, version }])));
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["supervisor", "technician"] as const)("discards optional isActive: true on assignable %s accounts", async role => {
  const account = { ...supervisor, id: 2147483647, role };
  const first = { ...account, id: 2147483646 };
  const { api } = setup(Response.json(page([first, { ...account, isActive: true }], 3, 2, 1)));
  await expect(api.listAssignableAccounts({ role, limit: 2, offset: 1 }, signal())).resolves.toStrictEqual(page([first, account], 3, 2, 1));
});

it.each([false, null, "true", 1])("rejects the entire lookup page for invalid isActive %j", async isActive => {
  const account = { ...supervisor, role: "supervisor" };
  const { api } = setup(Response.json(page([account, { ...account, id: 52, isActive }])));
  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["77777777-7", null])("discards additive client RUT %j in detail, register and agenda", async rut => {
  const client = { ...agendaItem.client, rut };
  const { api } = setup(
    Response.json({ ...basicDetail, client }), Response.json({ ...detail, client }),
    Response.json(page([{ ...summary, client }])), Response.json(page([{ ...agendaItem, client }])),
  );
  await expect(api.getJob(31, "finance", signal())).resolves.toStrictEqual(basicDetail);
  await expect(api.getJob(31, "management", signal())).resolves.toStrictEqual(detail);
  await expect(api.listJobs({}, "management", signal())).resolves.toStrictEqual(page([summary]));
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).resolves.toStrictEqual(page([agendaItem]));
});

it.each(["contact", "representative"] as const)("still rejects private client %s alongside additive RUT", async field => {
  const client = { ...agendaItem.client, rut: "77777777-7", [field]: null };
  const { api } = setup(Response.json({ ...basicDetail, client }));
  await expect(api.getJob(31, "finance", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("still rejects wrong known types in scheduled responses with additive fields", async () => {
  const budget = { amount: 100 };
  const { api } = setup(
    Response.json({ ...page([{ ...summary, budget, futureField: true, version: "1" }]), cursor: "next" }),
    Response.json({ ...detail, budget, futureField: true, supervisor: { ...detail.supervisor, isActive: "true" } }),
    Response.json({ ...page([{ ...agendaItem, futureField: true, client: { ...agendaItem.client, id: "41" } }]), cursor: "next" }),
    Response.json({ ...page([basicSummary]), total: "1", cursor: "next" }),
  );
  await expect(api.listJobs({}, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({}, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([null, 12])("retains the documented budgetId %s on summaries and details", async budgetId => {
  const { api } = setup(Response.json(page([{ ...basicSummary, budgetId }])), Response.json({ ...basicDetail, budgetId }));
  await expect(api.listJobs({ status: "en_proceso" }, "finance", signal())).resolves.toEqual(page([{ ...basicSummary, budgetId }]));
  await expect(api.getJob(31, "reader", signal())).resolves.toEqual({ ...basicDetail, budgetId });
});

it.each([
  { name: " " }, { location: "" }, { description: "" }, { description: " padded " },
  { description: "x".repeat(501) }, { description: undefined }, { closedAt: undefined },
  { closedAt: "2026-11-24T12:00:00Z" }, { budgetId: "12" }, { id: 32 },
  { supervisor: null }, { technicians: [] }, { closedBy: 51 }, { closure: null },
  ...["", " ", " Cliente ", "x".repeat(201), "A\u0007B"].map(name => ({ client: { ...agendaItem.client, name } })),
])("rejects invalid basic detail fields %j", async invalid => {
  const { api } = setup(Response.json({ ...basicDetail, ...invalid }));
  await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["management", "supervisor", "technician"] as const)("decodes operational detail for %s with retained inactive assignments", async role => {
  const body = {
    ...detail, supervisor: { ...detail.supervisor, isActive: role !== "technician" },
    technicians: [technician, { ...technician, id: 62, isActive: false }],
  };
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

it.each([null, "2026-12-05T15:00:00Z", "2026-12-05T15:00:00.000Z"])("decodes a closed job with closure timestamp %s", async closedAt => {
  const body = { ...basicDetail, status: "finalizada", closedAt };
  const { api } = setup(Response.json(body));
  await expect(api.getJob(31, "finance", signal())).resolves.toEqual(body);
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
  const filters: AgendaFilters = { status: "en_proceso" };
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
    Response.json(page([{ ...supervisor, role: "technician" }])),
    Response.json({ ...detail, technicians: [{ ...technician, id: 62 }, technician] }),
  );
  for (const request of [
    api.listJobs({ status: "en_proceso" }, "technician", signal()),
    api.listJobs({ status: "en_proceso" }, "supervisor", signal()),
    api.listJobs({ status: "en_proceso" }, "reader", signal()),
    api.listAssignableAccounts({ role: "supervisor" }, signal()), api.getJob(31, "management", signal()),
  ]) {
    await expect(request).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  }
});

it.each([
  ["budgetId", null],
  ["budget", { amount: 100 }],
] as const)("rejects %s on an otherwise valid agenda item", async (field, value) => {
  const { api } = setup(Response.json(page([{ ...agendaItem, [field]: value }])));
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("round-trips a creation with 100 technicians and preserves Unicode text on the wire", async () => {
  const id = 2147483647;
  const technicians = Array.from({ length: 100 }, (_, index) => ({ ...technician, id: id - 100 + index }));
  const input = {
    ...createInput, clientId: id, supervisorId: id, technicianIds: technicians.map(account => account.id).reverse(),
    name: "🛠".repeat(100), location: "🧱".repeat(250), description: "e\u0301".repeat(250),
  };
  const receipt = {
    ...detail, id, name: input.name, location: input.location, description: input.description, technicians,
    client: { ...detail.client, id }, supervisor: { ...detail.supervisor, id },
  };
  const { api, fetcher } = setup(creationReceipt({ ...receipt, technicianIds: input.technicianIds }, `/api/jobs/${id}`));
  await expect(api.createJob(input, key, signal())).resolves.toStrictEqual(receipt);
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(input);
});

it.each([["name", 200], ["location", 500], ["description", 500]] as const)(
  "enforces the UTF-16 request limit for %s before POST and PATCH", async (field, limit) => {
    const atLimit = "a".repeat(limit - 2) + "🛠";
    const overLimit = "a".repeat(limit - 1) + "🛠";
    const created = { ...detail, [field]: atLimit };
    const updated = { ...created, version: 2 };
    const { api, fetcher } = setup(creationReceipt(created), Response.json(updated));
    const create = (value: string) => api.createJob({ ...createInput, [field]: ` ${value} ` }, key, signal());
    const update = (value: string) => api.updateJob(31, { version: 1, [field]: ` ${value} ` }, signal(), detail);

    for (const send of [create, update]) {
      await expect(send(overLimit)).rejects.toMatchObject({
        code: "VALIDATION_FAILED", status: 400, feedback: { fields: { [field]: "Revisa el largo o rango permitido." } },
      });
    }
    expect(fetcher).not.toHaveBeenCalled();
    await expect(create(atLimit)).resolves.toEqual(created);
    await expect(update(atLimit)).resolves.toEqual(updated);
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body))[field])).toEqual([atLimit, atLimit]);
  },
);

it.each([
  ["jobs", (api: JobsApi, q: string) => api.listJobs({ status: "en_proceso", q }, "reader", signal())],
  ["assignable accounts", (api: JobsApi, q: string) => api.listAssignableAccounts({ role: "supervisor", q }, signal())],
] as const)("enforces the UTF-16 search limit for %s before GET", async (_endpoint, list) => {
  const atLimit = "a".repeat(98) + "🛠";
  const overLimit = "a".repeat(99) + "🛠";
  const { api, fetcher } = setup(Response.json(page([])));

  await expect(list(api, overLimit)).rejects.toMatchObject({
    code: "VALIDATION_FAILED", status: 400,
    feedback: { fields: { "query.q": "El término de búsqueda debe tener entre 1 y 100 caracteres." } },
  });
  expect(fetcher).not.toHaveBeenCalled();
  await expect(list(api, ` ${atLimit} `)).resolves.toEqual(page([]));
  expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get("q")).toBe(atLimit);
});

it.each([["name", 200], ["location", 500], ["description", 500]] as const)(
  "decodes stored %s at its code-point limit and rejects one more", async (field, limit) => {
    const atLimit = "🛠".repeat(limit);
    const stored = { ...basicDetail, [field]: atLimit };
    const { api } = setup(Response.json(stored), Response.json({ ...stored, [field]: atLimit + "a" }));
    await expect(api.getJob(31, "reader", signal())).resolves.toEqual(stored);
    await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  },
);

it("accepts int32-max no-op mutation receipts without wrapping the version", async () => {
  const max = 2147483647;
  const current = { ...detail, id: max, version: max };
  const { api, fetcher } = setup(Response.json(current), Response.json(current), Response.json({ ...current, version: 1 }));
  await expect(api.updateJob(max, { version: max, name: current.name }, signal(), current)).resolves.toEqual(current);
  const team = { version: max, supervisorId: supervisor.id, technicianIds: [technician.id] };
  await expect(api.replaceAssignments(max, team, signal(), current)).resolves.toEqual(current);
  await expect(api.replaceAssignments(max, team, signal(), current)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    `/api/jobs/${max}`, `/api/jobs/${max}/assignments`, `/api/jobs/${max}/assignments`,
  ]);
});

it.each([
  ["job ID", { id: 2147483648 }], ["job code", { jobCode: "obr-001" }],
  ["name controls", { name: "Obra\u0085Sur" }], ["name length", { name: "e\u0301".repeat(101) }],
  ["location controls", { location: "Obra\nSur" }], ["location length", { location: "🛠".repeat(501) }],
  ["client type", { client: null }], ["client ID", { client: { ...detail.client, id: 0 } }],
  ["client name type", { client: { ...detail.client, name: null } }],
  ["start date", { startDate: "2026-11-31" }], ["end date", { endDate: "2026-11-22" }],
  ["status", { status: "pending" }],
] as const)("rejects invalid shared %s in detail, register and agenda projections", async (_field, invalid) => {
  const { api } = setup(
    Response.json({ ...basicDetail, ...invalid }),
    Response.json(page([{ ...basicSummary, ...invalid }])),
    Response.json(page([{ ...agendaItem, ...invalid }])),
  );
  await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({ status: "en_proceso" }, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  { createdAt: "1900-02-29T12:00:00Z" }, { createdAt: "2026-11-23T24:01:00Z" },
  { updatedAt: "2026-11-23T12:00:60Z" }, { updatedAt: null },
  { version: "1" }, { version: 2147483648 },
  { closedAt: "2026-11-23T12:00:00Z", status: "en_proceso" },
])("rejects invalid persisted detail scalar values %j", async invalid => {
  const { api } = setup(Response.json({ ...basicDetail, ...invalid }));
  await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["missing supervisor", { supervisor: undefined }],
  ["wrong supervisor role", { supervisor: { ...detail.supervisor, role: "technician" } }],
  ["wrong activity type", { supervisor: { ...detail.supervisor, isActive: 1 } }],
  ["blank technician label", { technicians: [{ ...technician, displayName: " " }] }],
  ["null technician array", { technicians: null }],
  ["cross-role ID", { technicians: [{ ...technician, id: supervisor.id }] }],
  ["duplicate technician ID", { technicians: [technician, { ...technician, displayName: "Otra cuenta" }] }],
  ["101 technician assignments", {
    technicians: Array.from({ length: 101 }, (_, index) => ({ ...technician, id: 100 + index })),
  }],
] as const)("rejects an operational detail with %s", async (_case, invalid) => {
  const { api } = setup(Response.json({ ...detail, ...invalid }));
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  null, [], { ...page([]), items: null }, { ...page([]), total: "0" },
  page([], -1), page([], 1.5), page([], 1), page([null]),
])("rejects a malformed collection page or item %j across all collection endpoints", async body => {
  const { api } = setup(Response.json(body), Response.json(body), Response.json(body));
  await expect(api.listJobs({ status: "en_proceso" }, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAgenda({ status: "en_proceso" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("accepts the int32 pagination total and rejects an otherwise valid page exceeding it", async () => {
  const result = page([basicSummary], 2147483647, 1);
  const { api } = setup(Response.json(result), Response.json({ ...result, total: result.total + 1 }));
  const filters = { status: "en_proceso", limit: 1 } as const;
  await expect(api.listJobs(filters, "reader", signal())).resolves.toEqual(result);
  await expect(api.listJobs(filters, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("passes a literal technician lookup on the last possible item and rejects a different role", async () => {
  const account = { id: 2147483647, displayName: "Téc_% Demo", role: "technician" };
  const result = page([account], 2147483647, 1, 2147483646);
  const { api, fetcher } = setup(
    Response.json(result), Response.json({ ...result, items: [{ ...account, role: "supervisor" }] }),
  );
  const filters = { role: "technician", q: " Téc_% ", limit: 1, offset: 2147483646 } as const;
  await expect(api.listAssignableAccounts(filters, signal())).resolves.toEqual(result);
  await expect(api.listAssignableAccounts(filters, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(new URL(String(fetcher.mock.calls[0][0])).search).toBe("?role=technician&q=T%C3%A9c_%25&limit=1&offset=2147483646");
});

it("stops duplicate-code lookup when the first bucket fails", async () => {
  const { api, fetcher } = setup(Response.json({ code: "FORBIDDEN" }, { status: 403 }));
  await expect(findJobByCode(api, "OBR-001", "reader", signal())).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(fetcher).toHaveBeenCalledOnce();
  const reason = new DOMException("No time left", "TimeoutError");
  await expect(findJobByCode(api, "OBR-001", "reader", AbortSignal.abort(reason))).rejects.toBe(reason);
  expect(fetcher).toHaveBeenCalledOnce();
});

it("discards an exact code match returned by an adapter after the lookup was cancelled", async () => {
  const controller = new AbortController();
  const { api, fetcher } = setup(Response.json(page([summary])));
  const listJobs: JobsApi["listJobs"] = async (...args) => {
    const result = await api.listJobs(...args);
    controller.abort("navigation");
    return result;
  };
  await expect(findJobByCode({ listJobs }, "OBR-001", "management", controller.signal))
    .rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(new URL(String(fetcher.mock.calls[0][0])).search).toBe("?status=en_proceso&q=OBR-001&limit=20&offset=0");
});

const nameEdit = { version: 7, name: "Obra norte" };
const clearTeam = { version: 7, supervisorId: 51, technicianIds: [] };
const writeMethods = ["PATCH", "PUT"] as const;
const edit = {
  PATCH: (api: JobsApi, current: OperationalJobDetail, requestSignal = signal()) =>
    api.updateJob(31, nameEdit, requestSignal, current),
  PUT: (api: JobsApi, current: OperationalJobDetail, requestSignal = signal()) =>
    api.replaceAssignments(31, clearTeam, requestSignal, current),
};
const editedDetail = {
  PATCH: { ...versionSevenDetail, name: nameEdit.name, version: 8 },
  PUT: { ...versionSevenDetail, technicians: [], version: 8 },
};

it("requires the full current detail at the type boundary for assignment PUT", () => {
  expectTypeOf<Parameters<JobsApi["replaceAssignments"]>>()
    .toEqualTypeOf<[number, ReplaceJobAssignmentsInput, AbortSignal, OperationalJobDetail]>();
});

for (const method of writeMethods) {
  it(`keeps the budget ID and ignores opaque additive fields on ${method} without weakening receipt checks`, async () => {
    const current = { ...versionSevenDetail, budget: 100 };
    const expected = editedDetail[method];
    const receipt = {
      ...expected, budget: { amount: 200 }, budgetId: 2, futureField: true,
      client: { ...expected.client, futureField: true },
      supervisor: { ...expected.supervisor, futureField: true },
      technicians: expected.technicians.map(assignment => ({ ...assignment, futureField: true })),
    };
    const { api } = setup(Response.json(receipt), Response.json({ ...receipt, version: "8" }),
      Response.json({ ...receipt, name: "Not the saved name" }));
    await expect(edit[method](api, current)).resolves.toStrictEqual({ ...expected, budgetId: 2 });
    await expect(edit[method](api, current)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(edit[method](api, current)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it.each([{ id: 32 }, { version: 6 }])(`rejects a mismatched ${method} snapshot %j before fetch`, async mismatch => {
    const { api, fetcher } = setup(Response.json(editedDetail[method]));
    await expect(edit[method](api, { ...versionSevenDetail, ...mismatch })).rejects.toMatchObject({
      code: "INVALID_JOB_SNAPSHOT",
      feedback: {
        message: "Los datos de la obra no coinciden con la solicitud. Vuelve a cargar el detalle antes de guardar.",
        fields: {}, recovery: "refresh-and-review",
      },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["client name", { client: { ...detail.client, name: "Cliente renombrado" } }],
    ["supervisor display name", { supervisor: { ...detail.supervisor, displayName: "Supervisora renombrada" } }],
    ["supervisor activity", { supervisor: { ...detail.supervisor, isActive: false } }],
    ["technician display name", { technicians: [{ ...technician, displayName: "Técnica renombrada" }] }],
    ["technician activity", { technicians: [{ ...technician, isActive: false }] }],
  ] as const)(`accepts a ${method} receipt with independently changed %s`, async (_field, joined) => {
    const current = versionSevenDetail;
    const receipt = method === "PATCH" ? { ...editedDetail.PATCH, ...joined } : { ...current, ...joined };
    const { api } = setup(Response.json(receipt));
    const pending = method === "PATCH" ? edit.PATCH(api, current)
      : api.replaceAssignments(31, { ...clearTeam, technicianIds: [61] }, signal(), current);
    await expect(pending).resolves.toEqual(receipt);
  });

  it.each([true, false])(`checks ${method} against the snapshot captured at dispatch (valid receipt: %s)`, async valid => {
    const current = structuredClone(versionSevenDetail);
    const receipt = structuredClone(editedDetail[method]);
    let release!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>().mockReturnValue(new Promise(resolve => { release = resolve; }));
    const api = createJobsApi({ fetcher });
    const pending = edit[method](api, current);
    expect(fetcher).toHaveBeenCalledOnce();
    if (method === "PATCH") {
      current.technicians[0].id = 62;
      if (!valid) receipt.technicians[0].id = 62;
    } else {
      current.version = 8;
      if (!valid) receipt.version = 9;
    }
    release(Response.json(receipt));
    if (valid) await expect(pending).resolves.toEqual(receipt);
    else await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it(`maps the documented ${method} 404 to return-to-list feedback`, async () => {
    const { api, fetcher } = setup(Response.json({ code: "NOT_FOUND" }, { status: 404 }));
    const rejected = vi.fn();
    await edit[method](api, versionSevenDetail).then(() => expect.unreachable("Expected a write rejection"), rejected);
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "NOT_FOUND", status: 404 }));
    const error: unknown = rejected.mock.calls[0][0];
    expect(jobError(error, "update")).toEqual({
      message: "La obra no está disponible.", fields: {}, recovery: "return-to-list",
    });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.any(URL), expect.objectContaining({ method }));
  });

  it.each([
    ["before creation", "2026-11-24T12:00:00Z", "2026-11-24T12:00:00Z", "2026-11-23T12:00:00Z"],
    ["before the previous write", "2026-11-23T12:00:00Z", "2026-11-25T12:00:00.002Z", "2026-11-25T12:00:00.001Z"],
  ])(`accepts an effective ${method} timestamp %s`, async (_case, createdAt, previousWrite, updatedAt) => {
    const current = { ...versionSevenDetail, createdAt, updatedAt: previousWrite };
    const receipt = { ...editedDetail[method], createdAt, updatedAt };
    const { api } = setup(Response.json(receipt));
    await expect(edit[method](api, current)).resolves.toEqual(receipt);
  });
}

for (const method of writeMethods) {
  const current = {
    ...versionSevenDetail, createdAt: "2026-11-23T12:00:00.1Z", updatedAt: "2026-11-25T12:00:00.1Z",
  };
  const receipt = { ...current, createdAt: "2026-11-23T12:00:00.100Z", updatedAt: "2026-11-25T12:00:00.100Z" };
  const submitNoOp = (api: JobsApi) => method === "PATCH"
    ? api.updateJob(31, { version: current.version, name: current.name }, signal(), current)
    : api.replaceAssignments(31, { ...clearTeam, technicianIds: [61] }, signal(), current);

  it(`accepts equivalent fractional timestamps in a no-op ${method} receipt`, async () => {
    const { api } = setup(Response.json(receipt));
    await expect(submitNoOp(api)).resolves.toEqual(receipt);
  });

  it.each([
    ["createdAt", "2026-11-23T12:00:00.100000001Z"],
    ["updatedAt", "2026-11-25T12:00:00.100000001Z"],
  ])(`rejects a no-op ${method} receipt when %s differs by one nanosecond`, async (field, timestamp) => {
    const { api } = setup(Response.json({ ...receipt, [field]: timestamp }));
    await expect(submitNoOp(api)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
}

it("accepts an equivalent creation timestamp in an effective PATCH receipt", async () => {
  const current = { ...versionSevenDetail, createdAt: "2026-11-23T12:00:00.100Z" };
  const receipt = { ...editedDetail.PATCH, createdAt: "2026-11-23T12:00:00.1Z" };
  const { api } = setup(Response.json(receipt));
  await expect(edit.PATCH(api, current)).resolves.toEqual(receipt);
});

it("does not allow a no-op PATCH to advance its timestamp by one millisecond", async () => {
  const current = { ...versionSevenDetail, updatedAt: "2026-11-25T12:00:00.002Z" };
  const { api } = setup(Response.json({ ...current, updatedAt: "2026-11-25T12:00:00.003Z" }));
  await expect(api.updateJob(31, { version: 7, name: current.name }, signal(), current))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["an effective replacement at the same version", clearTeam, { ...editedDetail.PUT, version: 7 }],
  ["an unchanged team at the next version", { ...clearTeam, technicianIds: [61] }, { ...versionSevenDetail, version: 8 }],
  ["an unchanged team at a different instant", { ...clearTeam, technicianIds: [61] },
    { ...versionSevenDetail, updatedAt: "2026-11-23T12:01:00Z" }],
  ["changed metadata", clearTeam, { ...editedDetail.PUT, name: "Unexpected name" }],
  ["a different client ID", clearTeam, { ...editedDetail.PUT, client: { ...detail.client, id: 42 } }],
  ["a wrong supervisor role", clearTeam, { ...editedDetail.PUT, supervisor: { ...detail.supervisor, role: "technician" } }],
  ["a wrong technician role", { ...clearTeam, technicianIds: [61] },
    { ...versionSevenDetail, technicians: [{ ...technician, role: "supervisor" }] }],
] as const)("rejects a PUT receipt with %s", async (_case, payload, receipt) => {
  const { api } = setup(Response.json(receipt));
  await expect(api.replaceAssignments(31, payload, signal(), versionSevenDetail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["omitted name in a location-only edit", { location: "Talca" }, { location: "Talca", name: "Unexpected name" }],
  ["old description after a clear", { description: null }, { description: "Stored description" }],
] as const)("rejects a PATCH receipt with %s", async (_case, patch, changes) => {
  const current = { ...versionSevenDetail, description: "Stored description" };
  const { api } = setup(Response.json({ ...current, ...changes, version: 8 }));
  await expect(api.updateJob(31, { version: 7, ...patch }, signal(), current)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("rejects a capped success receipt for an effective PATCH at the maximum version", async () => {
  const max = 2147483647;
  const current = { ...versionSevenDetail, version: max };
  const { api, fetcher } = setup(Response.json({ ...current, name: nameEdit.name }));
  await expect(api.updateJob(31, { ...nameEdit, version: max }, signal(), current)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each([200, 401, 403])("discards a jobs HTTP %s completed just before navigation", async status => {
  const caller = new AbortController();
  const clearTimer = globalThis.clearTimeout;
  vi.spyOn(globalThis, "clearTimeout").mockImplementationOnce((...args) => {
    clearTimer(...args);
    queueMicrotask(() => caller.abort("navigation"));
  });
  const body = status === 200 ? basicDetail : { code: status === 401 ? "SESSION_REQUIRED" : "FORBIDDEN" };
  const { api, fetcher } = setup(Response.json(body, { status }));
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    const error = await api.getJob(31, "reader", caller.signal).catch((failure: unknown) => failure);
    expect(jobError(error, "read")).toEqual({ message: "", fields: {}, recovery: "cancelled" });
    expect(expire).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
  } finally { window.removeEventListener("omega:session-required", expire); }
});

it("discards sign-in feedback when the jobs expiry listener cancels the caller", async () => {
  const caller = new AbortController();
  const { api } = setup(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  const expire = vi.fn(() => caller.abort("session expired"));
  window.addEventListener("omega:session-required", expire);
  try {
    const error = await api.getJob(31, "reader", caller.signal).catch((failure: unknown) => failure);
    expect(jobError(error, "read")).toEqual({ message: "", fields: {}, recovery: "cancelled" });
    expect(expire).toHaveBeenCalledOnce();
  } finally { window.removeEventListener("omega:session-required", expire); }
});

it.each(["deadline", "navigation"] as const)("cancels create body consumption on %s", async interruption => {
  const encoder = new TextEncoder();
  let releasePull!: () => void;
  const stalledPull = new Promise<void>(resolve => { releasePull = resolve; });
  const pull = vi.fn((stream: ReadableStreamDefaultController<Uint8Array>) => {
    if (pull.mock.calls.length === 1) {
      stream.enqueue(encoder.encode("{"));
      return;
    }
    return stalledPull;
  });
  const cancel = vi.fn().mockRejectedValue(new Error("Producer teardown failed"));
  const response = new Response(new ReadableStream({ pull, cancel }), { status: 403 });
  const { api, fetcher } = setup(response);
  const caller = new AbortController();
  const reason = new DOMException("Request ended", interruption === "deadline" ? "TimeoutError" : "AbortError");
  const pending = api.createJob(createInput, key, caller.signal);
  const outcome = interruption === "deadline"
    ? expect(pending).rejects.toMatchObject({ code: "HTTP_403", status: 403 })
    : expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await new Promise(resolve => setTimeout(resolve, 0));
  const pullsBeforeAbort = pull.mock.calls.length;
  caller.abort(reason);
  await outcome;
  expect(response.bodyUsed).toBe(true);
  expect(pullsBeforeAbort).toBe(2);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(reason);
  expect(response.body?.locked).toBe(false);
  releasePull();
  await Promise.resolve();
  expect(pull).toHaveBeenCalledTimes(pullsBeforeAbort);
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each(["caller", "transport"] as const)("cancels a body delivered after the %s deadline while awaiting headers", async deadline => {
  vi.useFakeTimers();
  const caller = new AbortController();
  let deliver!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockReturnValue(new Promise(resolve => { deliver = resolve; }));
  const request = createJobsApi({ fetcher, timeoutMs: 50 }).getJob(31, "management", caller.signal);
  const rejection = deadline === "caller" ? expect(request).rejects.toMatchObject({ name: "TimeoutError" })
    : expect(request).rejects.toMatchObject({ code: "TIMEOUT" });
  try {
    if (deadline === "caller") caller.abort(new DOMException("Caller deadline", "TimeoutError"));
    else await vi.advanceTimersByTimeAsync(50);
    await rejection;

    let releasePull!: () => void;
    const blocked = new Promise<void>(resolve => { releasePull = resolve; });
    const pull = vi.fn(() => blocked);
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ pull, cancel }));
    await Promise.resolve();
    expect(pull).toHaveBeenCalledOnce();
    deliver(response);
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledExactlyOnceWith(fetcher.mock.calls[0][1]?.signal?.reason);
    expect(response.body?.locked).toBe(false);
    releasePull();
    await vi.advanceTimersByTimeAsync(0);
    expect(pull).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

it.each([
  ["agenda status", Response.json(page([{ ...agendaItem, status: "finalizada" }])),
    (api: JobsApi) => api.listAgenda({ status: "en_proceso" }, signal())],
  ["summary version", Response.json(page([{ ...basicSummary, version: 0 }])),
    (api: JobsApi) => api.listJobs({ status: "en_proceso" }, "reader", signal())],
  ["forbidden supervisor activity on a summary", Response.json(page([{ ...summary, supervisor: { ...supervisor, isActive: true } }])),
    (api: JobsApi) => api.listJobs({ status: "en_proceso" }, "supervisor", signal())],
  ["malformed closure timestamp", Response.json({ ...basicDetail, status: "finalizada", closedAt: "2026-11-31T12:00:00Z" }),
    (api: JobsApi) => api.getJob(31, "reader", signal())],
] as const)("rejects an otherwise valid job projection with %s", async (_case, response, run) => {
  const { api, fetcher } = setup(response);
  await expect(run(api)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each([
  ["6BA7B810-9DAD-11D1-80B4-00C04FD430C8", { ...detail, supervisor: { ...detail.supervisor, isActive: false } }],
  ["01890A5D-AC96-7BDE-AA48-123456789ABC", { ...detail, technicians: [{ ...technician, isActive: false }] }],
] as const)("accepts a create receipt with an inactive assignee and sends UUID %s outside v4 or nil", async (uuid, receipt) => {
  const { api, fetcher } = setup(creationReceipt(receipt));
  await expect(api.createJob(createInput, uuid, signal())).resolves.toEqual(receipt);
  expect(new Headers(fetcher.mock.calls[0][1]?.headers).get("Idempotency-Key")).toBe(uuid.toLowerCase());
});

it("rejects an invalid create key, a budget field and a sort filter before fetch", async () => {
  const { api, fetcher } = setup();
  const budgetInput = { ...createInput, budget: 10 };
  const filters = { status: "en_proceso", sort: "name" } as const;
  for (const [run, fields] of [
    [() => api.createJob(createInput, "invalid-uuid", signal()), { "Idempotency-Key": "Revisa el formato de este campo." }],
    [() => api.createJob(budgetInput, key, signal()), { body: "La solicitud contiene campos no permitidos. Actualiza la página." }],
    [() => api.listJobs(filters, "reader", signal()), { query: "La solicitud contiene campos no permitidos. Actualiza la página." }],
  ] as const) {
    const error = await run().catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(jobError(error, "create").fields).toEqual(fields);
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([true, false])("checks PATCH supervisor against the nested snapshot at dispatch (valid receipt: %s)", async valid => {
  const current = structuredClone(versionSevenDetail);
  const receipt = structuredClone(editedDetail.PATCH);
  let release!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockReturnValue(new Promise(resolve => { release = resolve; }));
  const pending = edit.PATCH(createJobsApi({ fetcher }), current);
  expect(fetcher).toHaveBeenCalledOnce();
  current.supervisor.id = 52;
  if (!valid) receipt.supervisor.id = 52;
  release(Response.json(receipt));
  if (valid) await expect(pending).resolves.toEqual(receipt);
  else await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["navigation", "navigation after rejection", "deadline with 401", "deadline with network failure"])(
  "handles %s while duplicate recovery waits for its search", async interruption => {
    const caller = new AbortController();
    let reject!: (reason: unknown) => void;
    const listJobs = vi.fn<() => Promise<never>>().mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
    const pending = findJobByCode({ listJobs }, "OBR-001", "reader", caller.signal);
    const unauthorized = new JobFailure("SESSION_REQUIRED", 401, {
      message: "Tu sesión terminó. Inicia sesión de nuevo para continuar.", fields: {}, recovery: "sign-in",
    });
    const deadline = new DOMException("Caller deadline", "TimeoutError");
    if (interruption === "navigation after rejection") {
      const forbidden = new JobFailure("FORBIDDEN", 403, {
        message: "Tu perfil no tiene permiso para realizar esta acción.", fields: {}, recovery: "none",
      });
      reject(forbidden);
      queueMicrotask(() => caller.abort("navigation"));
    } else {
      caller.abort(interruption === "navigation" ? "navigation" : deadline);
      reject(interruption === "deadline with network failure" ? new TypeError("Network failure") : unauthorized);
    }
    if (interruption.startsWith("navigation")) await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    else await expect(pending).rejects.toBe(interruption === "deadline with 401" ? unauthorized : deadline);
    expect(listJobs).toHaveBeenCalledOnce();
  },
);

it("accepts a create receipt whose update timestamp precedes creation by one millisecond", async () => {
  const receipt = { ...detail, createdAt: "2026-11-23T12:00:00.002Z", updatedAt: "2026-11-23T12:00:00.001Z" };
  const { api } = setup(creationReceipt(receipt));
  await expect(api.createJob(createInput, key, signal())).resolves.toEqual(receipt);
});

it("accepts reversed UTC timestamps on GET and no-op mutation receipts", async () => {
  const receipt = { ...versionSevenDetail, updatedAt: "2025-11-23T12:00:00Z" };
  const { api } = setup(Response.json(receipt), Response.json(receipt), Response.json(receipt));
  await expect(api.getJob(31, "management", signal())).resolves.toEqual(receipt);
  await expect(api.updateJob(31, { version: 7, name: receipt.name }, signal(), receipt)).resolves.toEqual(receipt);
  await expect(api.replaceAssignments(31, { ...clearTeam, technicianIds: [61] }, signal(), receipt)).resolves.toEqual(receipt);
});

for (const method of writeMethods) {
  it.each([
    ...(["version", "jobCode", "status", "closedAt", "createdAt", "updatedAt",
      "name", "description", "location", "startDate", "endDate"] as const)
      .map(field => {
        const current: Partial<OperationalJobDetail> = { ...versionSevenDetail };
        delete current[field];
        return [field, current] as const;
      }),
    ["client", { ...versionSevenDetail, client: undefined }],
    ["supervisor", { ...versionSevenDetail, supervisor: undefined }],
    ["supervisor ID", { ...versionSevenDetail, supervisor: { ...detail.supervisor, id: undefined } }],
    ["team", { ...versionSevenDetail, technicians: undefined }],
    ["technician ID", { ...versionSevenDetail, technicians: [{ ...technician, id: undefined }] }],
    ["technician", { ...versionSevenDetail, technicians: [undefined] }],
    ["detail", undefined],
  ] as const)(`rejects a ${method} snapshot missing %s before fetch`, async (_field, current) => {
    const { api, fetcher } = setup(Response.json(editedDetail[method]));
    await expect(edit[method](api, current as OperationalJobDetail)).rejects.toMatchObject({
      code: "INVALID_JOB_SNAPSHOT", feedback: { recovery: "refresh-and-review" },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it(`accepts a complete proxied ${method} snapshot with uncloneable joined values`, async () => {
    const current = new Proxy({
      ...versionSevenDetail,
      supervisor: new Proxy(versionSevenDetail.supervisor, {}),
      extra: () => undefined,
    }, {});
    const receipt = editedDetail[method];
    const { api, fetcher } = setup(Response.json(receipt));
    await expect(edit[method](api, current)).resolves.toEqual(receipt);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it(`rejects a ${method} receipt for a different job ID`, async () => {
    const { api } = setup(Response.json({ ...editedDetail[method], id: 32 }));
    await expect(edit[method](api, versionSevenDetail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
}

const laterWrite = "2026-11-24T12:30:00.123Z";
const laterSupervisor = { ...detail.supervisor, id: 52 };
const laterTechnician = { ...technician, id: 62 };

it("accepts a later PATCH that changes location and clears a stored description", async () => {
  const current = { ...versionSevenDetail, description: "Descripción anterior" };
  const patch = { version: 7, location: "Concepción", description: null };
  const receipt = { ...current, ...patch, version: 8, updatedAt: laterWrite };
  const { api, fetcher } = setup(Response.json(receipt));
  await expect(api.updateJob(31, patch, signal(), current)).resolves.toEqual(receipt);
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(patch);
});

it("accepts a later PUT that replaces the supervisor and adds a technician", async () => {
  const replacement = { ...clearTeam, supervisorId: 52, technicianIds: [61, 62] };
  const receipt = { ...editedDetail.PUT, updatedAt: laterWrite, supervisor: laterSupervisor, technicians: [technician, laterTechnician] };
  const { api, fetcher } = setup(Response.json(receipt));
  await expect(api.replaceAssignments(31, replacement, signal(), versionSevenDetail)).resolves.toEqual(receipt);
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(replacement);
});

it.each([
  { description: "Otra descripción" }, { location: "Concepción" },
  { startDate: "2026-11-24" }, { endDate: "2026-12-05" },
])("rejects a PUT receipt with changed protected metadata %j", async change => {
  const { api } = setup(Response.json({ ...editedDetail.PUT, ...change }));
  await expect(edit.PUT(api, versionSevenDetail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

for (const method of ["POST", "PUT"] as const) {
  it.each([
    ["supervisorId", true], ["supervisorId", false], ["technicianIds", true], ["technicianIds", false],
  ] as const)(`uses the submitted ${method} team after the caller mutates %s (valid receipt: %s)`, async (field, valid) => {
    const input = { ...createInput, supervisorId: 52, technicianIds: [62] };
    const replacement = { ...clearTeam, supervisorId: input.supervisorId, technicianIds: input.technicianIds };
    let release!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>().mockReturnValue(new Promise(resolve => { release = resolve; }));
    const api = createJobsApi({ fetcher });
    const pending = method === "POST" ? api.createJob(input, key, signal())
      : api.replaceAssignments(31, replacement, signal(), versionSevenDetail);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ supervisorId: 52, technicianIds: [62] });
    if (field === "supervisorId") {
      input.supervisorId = 51;
      replacement.supervisorId = 51;
    } else {
      input.technicianIds[0] = 61;
    }
    const receipt = {
      ...(method === "POST" ? detail : editedDetail.PUT),
      supervisor: !valid && field === "supervisorId" ? detail.supervisor : laterSupervisor,
      technicians: [!valid && field === "technicianIds" ? technician : laterTechnician],
    };
    release(method === "POST" ? creationReceipt(receipt) : Response.json(receipt));
    if (valid) await expect(pending).resolves.toEqual(receipt);
    else await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
}

it("preserves the exact create and retry JSON with explicit null description and omitted technicians", async () => {
  const receipt = { ...detail, technicians: [] };
  const { api, fetcher } = setup(creationReceipt(receipt), creationReceipt(receipt));
  const input = { ...createInput, description: null, technicianIds: undefined };
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(api.createJob(input, key, signal())).resolves.toEqual(receipt);
  }
  const expected = {
    jobCode: "OBR-001", name: "Instalación", location: "Chillán", clientId: 41,
    startDate: "2026-11-23", endDate: "2026-12-04", supervisorId: 51, description: null,
  };
  expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([expected, expected]);
  expect(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key")))
    .toEqual([key.toLowerCase(), key.toLowerCase()]);
});

it("rejects a UUID with one missing hex digit before fetch", async () => {
  const { api, fetcher } = setup();
  await expect(api.createJob(createInput, key.slice(0, -1), signal())).rejects.toMatchObject({
    code: "VALIDATION_FAILED", status: 400, feedback: { fields: { "Idempotency-Key": "Revisa el formato de este campo." } },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["finance", "reader"] as const)("rejects operational detail and supervisor-bearing summaries for %s", async role => {
  const { api } = setup(Response.json(detail), Response.json(page([summary])));
  await expect(api.getJob(31, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs({ status: "en_proceso" }, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("keeps a decoded create 409 when the caller deadline lands before the adapter resumes", async () => {
  const caller = new AbortController();
  const clearTimer = globalThis.clearTimeout;
  vi.spyOn(globalThis, "clearTimeout").mockImplementationOnce((...args) => {
    clearTimer(...args);
    queueMicrotask(() => caller.abort(new DOMException("Caller deadline", "TimeoutError")));
  });
  const { api } = setup(Response.json({ code: "JOB_CODE_TAKEN" }, { status: 409 }));
  const message = "Este código de obra ya está registrado. Revisa la obra existente.";
  await expect(api.createJob(createInput, key, caller.signal)).rejects.toMatchObject({
    code: "JOB_CODE_TAKEN", status: 409, message, feedback: { message, fields: { jobCode: message }, recovery: "find-existing-job" },
  });
  expect(caller.signal.aborted).toBe(true);
});

it("discards an exact duplicate-code match when navigation follows a resolved search", async () => {
  const caller = new AbortController();
  let release!: (value: JobPage<typeof basicSummary>) => void;
  const result = new Promise<JobPage<typeof basicSummary>>(resolve => { release = resolve; });
  const listJobs = vi.fn().mockReturnValue(result);
  const pending = findJobByCode({ listJobs }, createInput.jobCode, "reader", caller.signal);
  release({ items: [basicSummary], total: 1, limit: 20, offset: 0 });
  queueMicrotask(() => caller.abort("navigation"));
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(listJobs).toHaveBeenCalledOnce();
});

for (const method of writeMethods) {
  it.each([
    ["null creation timestamp", { createdAt: null }],
    ["invalid update timestamp", { updatedAt: "2026-11-31T12:00:00Z" }],
    ["duplicate technicians", { technicians: [technician, technician] }],
    ["overlapping assignments", { technicians: [{ ...technician, id: supervisor.id }] }],
    ["oversized team", { technicians: Array.from({ length: 101 }, (_, index) => ({ ...technician, id: 61 + index })) }],
    ["invalid supervisor ID", { supervisor: { ...detail.supervisor, id: 0 } }],
    ["invalid client ID", { client: { ...detail.client, id: 0 } }],
    ["invalid version", { version: 2147483648 }],
    ["malformed job code", { jobCode: "bad code" }],
    ["unknown status", { status: "abierta" }],
    ["closure on an open job", { closedAt: detail.updatedAt }],
    ["invalid closure timestamp", { status: "finalizada", closedAt: "2026-11-31T12:00:00Z" }],
    ["blank stored name", { name: "" }],
    ["invalid stored location", { location: null }],
    ["invalid stored description", { description: "A\u0007B" }],
    ["invalid starting date", { startDate: "2026-11-31" }],
    ["invalid ending date", { endDate: "2026-12-32" }],
    ["reversed date range", { endDate: "2026-11-22" }],
  ] as const)(`rejects a ${method} snapshot with %s before dispatch`, async (_case, change) => {
    const current = { ...versionSevenDetail, ...change } as OperationalJobDetail;
    const { api, fetcher } = setup(Response.json(editedDetail[method]));
    await expect(edit[method](api, current)).rejects.toMatchObject({
      code: "INVALID_JOB_SNAPSHOT", feedback: { recovery: "refresh-and-review" },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
}

it("cannot confirm replacing a duplicate snapshot team at the old version", async () => {
  const current = { ...versionSevenDetail, technicians: [technician, technician] };
  const { api, fetcher } = setup(Response.json({ ...current, technicians: [technician, laterTechnician] }));
  await expect(api.replaceAssignments(31, { ...clearTeam, technicianIds: [61, 62] }, signal(), current))
    .rejects.toMatchObject({ code: "INVALID_JOB_SNAPSHOT" });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  ["name", { name: "Obra norte" }, { name: "Obra norte" }],
  ["location", { location: "Concepción" }, { location: "Concepción" }],
  ["description replacement", { description: "Descripción nueva" }, { description: "Descripción nueva" }],
  ["description clear", { description: null }, { description: null }],
  ["client ID", { clientId: 42 }, { client: { ...detail.client, id: 42 } }],
  ["start date", { startDate: "2026-11-24" }, { startDate: "2026-11-24" }],
  ["end date", { endDate: "2026-12-05" }, { endDate: "2026-12-05" }],
] as const)("confirms an effective PATCH changing only %s at the next version", async (_field, patch, change) => {
  const current = { ...versionSevenDetail, description: "Descripción anterior" };
  const receipt = { ...current, ...change, version: 8, updatedAt: laterWrite };
  const { api, fetcher } = setup(Response.json(receipt), Response.json({ ...receipt, version: 7 }));
  const input = { version: 7, ...patch };
  await expect(api.updateJob(31, input, signal(), current)).resolves.toEqual(receipt);
  await expect(api.updateJob(31, input, signal(), current)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(input);
});

it.each([
  ["supervisor only", 52, [61], laterSupervisor, [technician]],
  ["technician addition", 51, [61, 62], detail.supervisor, [technician, laterTechnician]],
  ["technician removal", 51, [], detail.supervisor, []],
  ["technician replacement", 51, [62], detail.supervisor, [laterTechnician]],
] as const)("confirms an effective PUT changing %s at the next version", async (_case, supervisorId, ids, supervisor, technicians) => {
  const receipt = { ...versionSevenDetail, supervisor, technicians, version: 8, updatedAt: laterWrite };
  const { api, fetcher } = setup(Response.json(receipt), Response.json({ ...receipt, version: 7 }));
  const input = { version: 7, supervisorId, technicianIds: [...ids] };
  await expect(api.replaceAssignments(31, input, signal(), versionSevenDetail)).resolves.toEqual(receipt);
  await expect(api.replaceAssignments(31, input, signal(), versionSevenDetail)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(input);
});

it("rejects a capped PUT receipt for an effective replacement at the maximum version", async () => {
  const version = 2147483647;
  const current = { ...versionSevenDetail, version };
  const receipt = { ...current, technicians: [], updatedAt: laterWrite };
  const { api, fetcher } = setup(Response.json(receipt), Response.json(current));
  await expect(api.replaceAssignments(31, { ...clearTeam, version }, signal(), current))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.replaceAssignments(31, { ...clearTeam, version, technicianIds: [61] }, signal(), current))
    .resolves.toEqual(current);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each(["POST", "PATCH", "PUT"] as const)("rejects a %s receipt when only the second technician differs", async method => {
  const current = { ...versionSevenDetail, technicians: [technician, laterTechnician] };
  const wrongTeam = [{ ...technician }, { ...laterTechnician, id: 63 }];
  const { api } = setup(method === "POST" ? creationReceipt({ ...detail, technicians: wrongTeam })
    : Response.json({ ...editedDetail[method], technicians: wrongTeam }));
  const pending = method === "POST" ? api.createJob({ ...createInput, technicianIds: [61, 62] }, key, signal())
    : method === "PATCH" ? edit.PATCH(api, current)
      : api.replaceAssignments(31, { ...clearTeam, technicianIds: [61, 62] }, signal(), versionSevenDetail);
  await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  ["before creation", "2026-11-22T12:00:00Z"],
  ["one millisecond before the last write", "2026-11-25T12:00:00.000Z"],
  ["at the last write", "2026-11-25T12:00:00.001Z"],
  ["after the last write", "2026-11-25T12:00:00.002Z"],
  ["unknown for a historical closure", null],
] as const)("accepts a closed job with closure %s", async (_case, closedAt) => {
  const record = { ...detail, status: "finalizada", closedAt, updatedAt: "2026-11-25T12:00:00.001Z" };
  const { api } = setup(Response.json(record));
  await expect(api.getJob(31, "management", signal())).resolves.toEqual(record);
});

it.each(["1", "12", "123", "1234", "12345", "000123", "1234567", "12345678", "123456789"])(
  "preserves a closed job's fractional timestamp .%sZ", async fraction => {
    const record = {
      ...detail, status: "finalizada", closedAt: `2026-11-25T12:00:00.${fraction}Z`,
      updatedAt: "2026-11-25T12:00:00.001Z",
    };
    const { api } = setup(Response.json(record));
    await expect(api.getJob(31, "management", signal())).resolves.toEqual(record);
  },
);

for (const field of ["closedAt", "createdAt", "updatedAt"] as const) {
  it.each(["2026-11-25T12:00:00.1234567890Z", "2026-11-25T12:00:00.1+00:00"])(
    `rejects a closed job with ${field} set to %s`, async timestamp => {
      const record = {
        ...basicDetail, status: "finalizada", closedAt: "2026-11-25T12:00:00.001Z", [field]: timestamp,
      };
      const { api } = setup(Response.json(record));
      await expect(api.getJob(31, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    },
  );
}

it.each([
  ["detail supervisor", { ...detail, supervisor: { ...detail.supervisor, id: 0 } },
    (api: JobsApi) => api.getJob(31, "management", signal())],
  ["detail technician", { ...detail, technicians: [{ ...technician, id: 61.5 }] },
    (api: JobsApi) => api.getJob(31, "technician", signal())],
  ["list supervisor", page([{ ...summary, supervisor: { ...supervisor, id: "51" } }]),
    (api: JobsApi) => api.listJobs({ status: "en_proceso" }, "supervisor", signal())],
  ["assignable account", page([{ ...supervisor, role: "supervisor", id: 2147483648 }]),
    (api: JobsApi) => api.listAssignableAccounts({ role: "supervisor" }, signal())],
  ["agenda client", page([{ ...agendaItem, client: { ...agendaItem.client, id: -1 } }]),
    (api: JobsApi) => api.listAgenda({ status: "en_proceso" }, signal())],
] as const)("rejects malformed linked IDs for %s", async (_case, body, run) => {
  const { api } = setup(Response.json(body));
  await expect(run(api)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([0, 1.5, -1, 2147483648])("rejects budgetId %s outside the positive int32 range on list and detail", async budgetId => {
  const { api } = setup(Response.json(page([{ ...summary, budgetId }])), Response.json({ ...detail, budgetId }));
  await expect(api.listJobs({ status: "en_proceso" }, "management", signal()))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([1, 2147483647])("preserves a valid budgetId at boundary %s", async budgetId => {
  const { api } = setup(Response.json(page([{ ...summary, budgetId }])), Response.json({ ...detail, budgetId }));
  await expect(api.listJobs({ status: "en_proceso" }, "management", signal())).resolves.toEqual(page([{ ...summary, budgetId }]));
  await expect(api.getJob(31, "management", signal())).resolves.toEqual({ ...detail, budgetId });
});

it("rejects a partially consumed create body even if the unread bytes form a valid receipt", async () => {
  const chunks = ["not JSON ", JSON.stringify(detail)];
  const response = new Response(new ReadableStream({
    start(stream) {
      for (const chunk of chunks) stream.enqueue(new TextEncoder().encode(chunk));
      stream.close();
    },
  }), { status: 201, headers: { Location: "/api/jobs/31" } });
  const reader = response.body!.getReader();
  await reader.read();
  reader.releaseLock();
  expect(response.bodyUsed).toBe(true);
  const { api, fetcher } = setup(response, creationReceipt());
  const pending = api.createJob(createInput, key, signal());
  await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await pending.then(undefined, error => expect(jobError(error, "create").recovery).toBe("retry-same-create"));
  expect(fetcher).toHaveBeenCalledOnce();
  await expect(api.createJob(createInput, key, signal())).resolves.toEqual(detail);
  expect(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key")))
    .toEqual([key.toLowerCase(), key.toLowerCase()]);
  expect(fetcher.mock.calls[1][1]?.body).toBe(fetcher.mock.calls[0][1]?.body);
});

it.each([TypeError, SyntaxError])("classifies a 201 stream read failure (%s) before decoding the receipt", async ErrorType => {
  const response = new Response(new ReadableStream({
    pull(stream) { stream.error(new ErrorType("Private transport failure")); },
  }), { status: 201, headers: { Location: "/api/jobs/31" } });
  const { api, fetcher } = setup(response);
  const decode = vi.spyOn(jobDecoders, "decodeJobDetail");
  try {
    const pending = api.createJob(createInput, key, signal());
    await expect(pending).rejects.toMatchObject({ code: "NETWORK" });
    await pending.then(undefined, error => expect(jobError(error, "create")).toEqual({
      message: "No pudimos conectar con Omega. Revisa tu conexión y vuelve a intentarlo. No pudimos confirmar si se creó la obra. Reintenta con la misma clave de idempotencia y los mismos datos.",
      recovery: "retry-same-create", fields: {},
    }));
    expect(decode).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(response.body?.locked).toBe(false);
  } finally { decode.mockRestore(); }
});

for (const kind of ["register", "agenda"] as const) {
  it.each([
    ["a job ending before from", { from: "2026-12-05" }, [agendaItem]],
    ["a job starting after to", { to: "2026-11-22" }, [agendaItem]],
    ["descending start dates", {}, [agendaItem, { ...agendaItem, id: 32, jobCode: "OBR-002", startDate: "2026-11-22" }]],
    ["descending IDs on the same date", {}, [{ ...agendaItem, id: 32, jobCode: "OBR-002" }, agendaItem]],
  ] as const)(`rejects ${kind} pages with %s`, async (_case, bounds, records) => {
    const items = kind === "register" ? records.map(job => ({ ...job, version: 1 })) : records;
    const { api } = setup(Response.json(page([...items])));
    const filters = { status: "en_proceso", ...bounds } as const;
    const pending = kind === "register" ? api.listJobs(filters, "reader", signal()) : api.listAgenda(filters, signal());
    await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
}

it("accepts inclusive overlap boundaries and the ID tie-breaker on agenda pages", async () => {
  const items = [agendaItem, { ...agendaItem, id: 32, jobCode: "OBR-002" },
    { ...agendaItem, id: 30, jobCode: "OBR-003", startDate: agendaItem.endDate }];
  const { api } = setup(Response.json(page(items)));
  await expect(api.listAgenda({ status: "en_proceso", from: agendaItem.endDate, to: agendaItem.endDate }, signal()))
    .resolves.toEqual(page(items));
});

it.each([
  [{ clientId: 42 }, summary, "management"],
  [{ supervisorId: 52 }, summary, "management"],
  [{ supervisorId: 51 }, basicSummary, "reader"],
] as const)("rejects a job page that cannot match its exact filter %j", async (filter, item, role) => {
  const { api } = setup(Response.json(page([item])));
  await expect(api.listJobs({ status: "en_proceso", ...filter }, role, signal()))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("rejects otherwise valid projections for an unsupported jobs read role", async () => {
  const role = "warehouse" as never;
  const { api } = setup(Response.json(page([basicSummary])), Response.json(detail));
  await expect(api.listJobs({ status: "en_proceso" }, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

for (const method of writeMethods) {
  it.each([
    ["supervisor role", { ...versionSevenDetail, supervisor: { ...detail.supervisor, role: "technician" } }],
    ["technician role", { ...versionSevenDetail, technicians: [{ ...technician, role: "supervisor" }] }],
    ["inherited assignment fields", { ...versionSevenDetail, technicians: [Object.create(technician)] }],
    ["unreadable creation time", Object.defineProperty({ ...versionSevenDetail }, "createdAt", {
      get() { throw new TypeError("Private snapshot error"); },
    })],
  ] as const)(`rejects an invalid ${method} snapshot with %s before fetch`, async (_case, current) => {
    const { api, fetcher } = setup(Response.json(editedDetail[method]));
    await expect(edit[method](api, current as OperationalJobDetail)).rejects.toMatchObject({
      code: "INVALID_JOB_SNAPSHOT",
      feedback: {
        message: "Los datos de la obra no coinciden con la solicitud. Vuelve a cargar el detalle antes de guardar.",
        recovery: "refresh-and-review",
      },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it(`accepts 100 stored technicians and the last version increment on ${method}`, async () => {
    const technicians = Array.from({ length: 100 }, (_, index) => ({ ...technician, id: 61 + index }));
    const current = { ...detail, version: 2147483646, technicians };
    const receipt = method === "PATCH" ? { ...current, version: 2147483647, name: "Obra norte" }
      : { ...current, version: 2147483647, technicians: [] };
    const { api, fetcher } = setup(Response.json(receipt));
    const pending = method === "PATCH" ? api.updateJob(31, { version: current.version, name: receipt.name }, signal(), current)
      : api.replaceAssignments(31, { version: current.version, supervisorId: 51, technicianIds: [] }, signal(), current);
    await expect(pending).resolves.toEqual(receipt);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).version).toBe(2147483646);
  });

  it.each([null, "2026-11-25T12:00:00Z"])(`rejects a fabricated open ${method} receipt for closedAt=%j and preserves the real conflict`, async closedAt => {
    const current = { ...versionSevenDetail, status: "finalizada" as const, closedAt };
    const { api, fetcher } = setup(Response.json(editedDetail[method]), Response.json({ code: "JOB_CLOSED" }, { status: 409 }));
    await expect(edit[method](api, current)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(edit[method](api, current)).rejects.toMatchObject({
      code: "JOB_CLOSED", status: 409,
      feedback: { message: "La obra está finalizada y no permite cambios.", recovery: "refresh-closed-job", fields: {} },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
}

it.each([
  ["warehouse", {}, page([], 7, 20, 20)],
  ["finance", { technicianId: 61 }, page([basicSummary], 21, 20, 20)],
  ["supervisor", { supervisorId: 51 }, page([summary], 21, 20, 20)],
  ["reader", { technicianId: 61 }, page([], 0, 20, 20)],
] as const)("rejects successful register pages with unauthorized role/filter combinations for %s", async (role, filters, body) => {
  const { api } = setup(Response.json(body), Response.json({ code: "FORBIDDEN" }, { status: 403 }),
    Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  const list = () => api.listJobs({ status: "en_proceso", offset: 20, ...filters }, role as Parameters<JobsApi["listJobs"]>[1], signal());
  await expect(list()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(list()).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  const expired = vi.fn();
  window.addEventListener("omega:session-required", expired);
  try {
    await expect(list()).rejects.toMatchObject({ code: "SESSION_REQUIRED", status: 401 });
    expect(expired).toHaveBeenCalledOnce();
  } finally { window.removeEventListener("omega:session-required", expired); }
});

it.each([
  ["job code", { ...basicSummary, jobCode: "OBR_NORTE" }, " obr_ "],
  ["job name", { ...basicSummary, name: "AVANCE 75%" }, " avance 75% "],
  ["client legal name", { ...basicSummary, client: { ...basicSummary.client, name: "Taller Ñuble_70%" } }, " ÑUBLE_70% "],
] as const)("validates normalized literal job search using %s", async (_field, item, q) => {
  const { api } = setup(Response.json(page([item])));
  await expect(api.listJobs({ status: "en_proceso", q }, "reader", signal())).resolves.toEqual(page([item]));
});

it("rejects ambiguous duplicate-code recovery across otherwise distinct job rows", async () => {
  const { api, fetcher } = setup(Response.json(page([basicSummary, { ...basicSummary, id: 32 }])));
  await expect(findJobByCode(api, basicSummary.jobCode, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(fetcher).toHaveBeenCalledOnce();
});

it("rejects duplicate job IDs even when distinct codes and dates are in order", async () => {
  const { api } = setup(Response.json(page([basicSummary, { ...basicSummary, jobCode: "OBR-002", startDate: basicSummary.endDate }])));
  await expect(api.listJobs({ status: "en_proceso" }, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([
  [[61, "Ana"], [61, "Bea"]],
  [[62, "Ana"], [61, "Ana"]],
] as const)("rejects repeated account IDs or misordered account rows (%j, %j)", async (...rows) => {
  const items = rows.map(([id, displayName]) => ({ id, displayName, role: "technician" }));
  const { api } = setup(Response.json(page(items)));
  await expect(api.listAssignableAccounts({ role: "technician" }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("accepts name order and increasing IDs for tied account names", async () => {
  const rows = [[63, "Alegre"], [61, "Ávila"], [62, "Ávila"]] as const;
  const items = rows.map(([id, displayName]) => ({ id, displayName, role: "technician" }));
  const { api } = setup(Response.json(page(items)));
  await expect(api.listAssignableAccounts({ role: "technician" }, signal())).resolves.toEqual(page(items));
});

it("allows an empty page at maximum offset but rejects an impossible job at that offset", async () => {
  const offset = 2147483647;
  const empty = page([], offset, 1, offset);
  const impossible = page([basicSummary], offset + 1, 1, offset);
  const { api } = setup(Response.json(empty), Response.json(impossible));
  const list = () => api.listJobs({ status: "en_proceso", limit: 1, offset }, "reader", signal());
  await expect(list()).resolves.toEqual(empty);
  await expect(list()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each(["en_proceso", "finalizada"] as const)("finds an exact %s code on page three", async status => {
  const candidates = Array.from({ length: 40 }, (_, index) => ({
    ...basicSummary, status, id: index + 1, jobCode: `OBR-001-${index}`,
  }));
  const exact = { ...basicSummary, id: 41, status };
  const responses = [
    Response.json(page(candidates.slice(0, 20), 41)), Response.json(page(candidates.slice(20), 41, 20, 20)),
    Response.json(page([exact], 41, 20, 40)),
  ];
  const previous = status === "finalizada" ? [Response.json(page([]))] : [];
  const { api, fetcher } = setup(...previous, ...responses);
  await expect(findJobByCode(api, "OBR-001", "reader", signal())).resolves.toEqual(exact);
  const requests = fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams);
  expect(requests.map(params => [params.get("status"), params.get("offset")])).toEqual([
    ...(previous.length ? [["en_proceso", "0"]] : []),
    [status, "0"], [status, "20"], [status, "40"],
  ]);
});

it("rejects a failed second status request instead of reporting no duplicate", async () => {
  const { api, fetcher } = setup(Response.json(page([])), new Response(null, { status: 503 }));
  await expect(findJobByCode(api, "OBR-001", "reader", signal())).rejects.toMatchObject({ code: "HTTP_503", status: 503 });
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams.get("status"))).toEqual(["en_proceso", "finalizada"]);
});

it("rejects a valid creation JSON followed by incomplete UTF-8 before schema decoding", async () => {
  const json = new TextEncoder().encode(JSON.stringify(detail));
  const response = new Response(new Uint8Array([...json, 0xe2, 0x82]), {
    status: 201, headers: { Location: "/api/jobs/31" },
  });
  const { api } = setup(response);
  const decode = vi.spyOn(jobDecoders, "decodeJobDetail");
  const rejected = vi.fn();
  try {
    await api.createJob(createInput, key, signal()).then(() => expect.unreachable("Expected invalid UTF-8"), rejected);
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "INVALID_RESPONSE" }));
    expect(decode).not.toHaveBeenCalled();
    expect(jobError(rejected.mock.calls[0][0], "create").recovery).toBe("retry-same-create");
  } finally { decode.mockRestore(); }
});

it("exposes the contract-specific detail and summary return types for every role", () => {
  const { api } = setup();
  expectTypeOf<Parameters<JobsApi["listJobs"]>[0]["status"]>().toEqualTypeOf<"en_proceso" | "finalizada" | undefined>();
  expectTypeOf<Parameters<JobsApi["listAgenda"]>[0]["status"]>().toEqualTypeOf<"en_proceso" | "finalizada">();
  expectTypeOf<BasicJobSummary>().not.toHaveProperty("budget");
  expectTypeOf<OperationalJobDetail>().not.toHaveProperty("budget");
  expectTypeOf(api.getJob<"management">).returns.toEqualTypeOf<Promise<OperationalJobDetail>>();
  expectTypeOf(api.getJob<"supervisor">).returns.toEqualTypeOf<Promise<OperationalJobDetail>>();
  expectTypeOf(api.getJob<"technician">).returns.toEqualTypeOf<Promise<OperationalJobDetail>>();
  expectTypeOf(api.getJob<"reader">).returns.toEqualTypeOf<Promise<BasicJobDetail>>();
  expectTypeOf(api.getJob<"finance">).returns.toEqualTypeOf<Promise<BasicJobDetail>>();

  expectTypeOf(api.listJobs<"management">).returns.toEqualTypeOf<Promise<JobPage<SupervisedJobSummary>>>();
  expectTypeOf(api.listJobs<"supervisor">).returns.toEqualTypeOf<Promise<JobPage<SupervisedJobSummary>>>();
  expectTypeOf(api.listJobs<"technician">).returns.toEqualTypeOf<Promise<JobPage<BasicJobSummary>>>();
  expectTypeOf(api.listJobs<"reader">).returns.toEqualTypeOf<Promise<JobPage<BasicJobSummary>>>();
  expectTypeOf(api.listJobs<"finance">).returns.toEqualTypeOf<Promise<JobPage<BasicJobSummary>>>();
});

it.each([
  ["technician", []],
  ["technician", [{ ...technician, isActive: false }]],
  ["supervisor", [technician]],
] as const)("rejects a %s detail that cannot contain the active requester (%j)", async (role, technicians) => {
  const body = { ...detail, supervisor: { ...detail.supervisor, isActive: role !== "supervisor" }, technicians };
  const { api } = setup(Response.json(body), Response.json(body));
  await expect(api.getJob(31, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.getJob(31, "management", signal())).resolves.toEqual(body);
});

it("requires one supervisor ID across a supervisor register page", async () => {
  const items = [summary, { ...summary, id: 32, jobCode: "OBR-002", supervisor: { id: 52, displayName: "Otra persona" } }];
  const sameActor = [summary, { ...items[1], supervisor }];
  const { api } = setup(Response.json(page(items)), Response.json(page(items)), Response.json(page(sameActor)),
    Response.json(page([], 5, 20, 20)));
  const filters = { status: "en_proceso" } as const;
  await expect(api.listJobs(filters, "supervisor", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs(filters, "management", signal())).resolves.toEqual(page(items));
  await expect(api.listJobs(filters, "supervisor", signal())).resolves.toEqual(page(sameActor));
  await expect(api.listJobs({ ...filters, offset: 20 }, "supervisor", signal())).resolves.toEqual(page([], 5, 20, 20));
});

it.each(["Σ", "σ"])("matches Greek sigma %j in job and account searches", async q => {
  const job = { ...basicSummary, name: "ΟΣ" };
  const account = { ...supervisor, role: "supervisor", displayName: "ΟΣ" };
  const { api } = setup(Response.json(page([job])), Response.json(page([account])));
  await expect(api.listJobs({ status: "en_proceso", q }, "reader", signal())).resolves.toEqual(page([job]));
  await expect(api.listAssignableAccounts({ role: "supervisor", q }, signal())).resolves.toEqual(page([account]));
});

it("accepts assignable-account ordering with the database collation", async () => {
  const items = [{ id: 51, role: "supervisor", displayName: "Nube" }, { id: 52, role: "supervisor", displayName: "Ñandú" }];
  const { api } = setup(Response.json(page(items)));
  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).resolves.toEqual(page(items));
});

it("decodes an assignable account with a UTF-8 character split across chunks", async () => {
  const body = page([{ ...supervisor, role: "supervisor", displayName: "Muñoz" }]);
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  // Split between 0xC3 and 0xB1, the UTF-8 bytes for ñ.
  const split = bytes.indexOf(0xc3) + 1;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, split));
      controller.enqueue(bytes.subarray(split));
      controller.close();
    },
  });
  const { api } = setup(new Response(stream, { headers: { "Content-Type": "application/json" } }));

  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).resolves.toEqual(body);
});

it.each(["register client", "agenda client", "register supervisor"])("rejects conflicting %s names for the same joined ID", async kind => {
  const client = { ...agendaItem.client, name: "Otro nombre" };
  const second = { id: 32, jobCode: "OBR-002" };
  const items = kind === "agenda client" ? [agendaItem, { ...agendaItem, ...second, client }]
    : [summary, { ...summary, ...second, ...(kind === "register client" ? { client } : {
      supervisor: { ...supervisor, displayName: "Otro nombre" },
    }) }];
  const { api } = setup(Response.json(page(items)));
  const filters = { status: "en_proceso" } as const;
  const pending = kind === "agenda client" ? api.listAgenda(filters, signal()) : api.listJobs(filters, "management", signal());
  await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it.each([0, 20])("requires a zero filtered total for mutually exclusive assignment filters at offset %s", async offset => {
  const { api } = setup(Response.json(page(offset === 0 ? [summary] : [], 1, 20, offset)),
    Response.json(page([], 0, 20, offset)));
  const filters = { status: "en_proceso", supervisorId: 51, technicianId: 51, offset } as const;
  await expect(api.listJobs(filters, "management", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(api.listJobs(filters, "management", signal())).resolves.toEqual(page([], 0, 20, offset));
});

it("reports an absent PUT body as required without asking for a metadata edit", async () => {
  const { api, fetcher } = setup();
  await expect(api.replaceAssignments(31, undefined as never, signal(), detail)).rejects.toMatchObject({
    code: "VALIDATION_FAILED", feedback: { fields: {
      body: "Completa este campo.", version: "Completa este campo.",
      supervisorId: "Completa este campo.", technicianIds: "Completa este campo.",
    } },
  });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([{ limit: 0, offset: 0 }, { limit: 19, offset: 0 }, { limit: 20, offset: 1 }])(
  "stops duplicate-code recovery on a broken pagination echo %j", async echo => {
    const listJobs = vi.fn()
      .mockResolvedValueOnce({ items: [], total: 1, ...echo })
      .mockRejectedValue(new Error("Unexpected request for another page"));
    await expect(findJobByCode({ listJobs }, "OBR-001", "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    expect(listJobs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "en_proceso", q: "OBR-001", limit: 20, offset: 0 }),
      "reader", expect.any(AbortSignal));
  },
);

it.each([413, 415])("preserves an internally timed out create HTTP %s with an independent body", async status => {
  vi.useFakeTimers();
  try {
    const cancel = vi.fn();
    const stream = new ReadableStream({ pull: () => new Promise<void>(() => {}), cancel }, { highWaterMark: 0 });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream, { status }));
    const pending = createJobsApi({ fetcher, timeoutMs: 100 }).createJob(createInput, key, signal());
    const rejected = vi.fn();
    const observed = pending.then(() => expect.unreachable("Expected a received HTTP rejection"), rejected);
    await vi.advanceTimersByTimeAsync(100);
    await observed;
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: `HTTP_${status}`, status }));
    expect(jobError(rejected.mock.calls[0][0], "create")).toEqual({
      message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  } finally { vi.useRealTimers(); }
});

it.each(["PATCH", "PUT"] as const)("rejects a dispatched %s with a transport timeout", async method => {
  vi.useFakeTimers();
  try {
    const fetcher = vi.fn<typeof fetch>().mockReturnValue(new Promise<Response>(() => {}));
    const api = createJobsApi({ fetcher, timeoutMs: 100 });
    const pending = method === "PATCH" ? api.updateJob(31, { version: 1, name: "Obra" }, signal(), detail)
      : api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), detail);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.any(URL), expect.objectContaining({ method }));
    const rejected = vi.fn();
    const observed = pending.then(() => expect.unreachable("Expected an update timeout"), rejected);
    await vi.advanceTimersByTimeAsync(100);
    await observed;
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "TIMEOUT" }));
    expect(jobError(rejected.mock.calls[0][0], "update").recovery).toBe("refresh-and-review");
  } finally { vi.useRealTimers(); }
});

it.each([
  [404, "FUTURE_CODE", "HTTP_404"],
  [409, "FUTURE_CODE", "HTTP_409"],
  [500, "FUTURE_CODE", "HTTP_500"],
] as const)("rejects an unknown GET HTTP %s before checking feedback", async (status, serverCode, code) => {
  const { api } = setup(Response.json({ code: serverCode, message: "PRIVATE_MARKER" }, { status }));
  const pending = api.getJob(31, "reader", signal());
  await expect(pending).rejects.toMatchObject({ code, status });
  await pending.then(undefined, error => expect(jobError(error, "read")).toEqual({
    message: status === 404 ? "La obra no está disponible." : status === 500
      ? "No pudimos completar la solicitud. Inténtalo más tarde." : "No pudimos completar la solicitud. Inténtalo de nuevo.",
    fields: {}, recovery: status === 404 ? "return-to-list" : "retry",
  }));
});

for (const role of ["supervisor", "technician", "finance", "reader"] as const) {
  it.each(["supervisorId", "technicianId"] as const)(`rejects a ${role} register with %s on both success and forbidden responses`, async field => {
    // Basic summaries omit the supervisor ID, so use an empty page to isolate the permissions check.
    const items = role === "supervisor" ? [summary] : field === "technicianId" ? [basicSummary] : [];
    const { api } = setup(Response.json(page(items)), Response.json({ code: "FORBIDDEN" }, { status: 403 }));
    const filters = { status: "en_proceso", [field]: 51 } as const;
    await expect(api.listJobs(filters, role, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    await expect(api.listJobs(filters, role, signal())).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });
}

it("accepts job path and assignment receipt IDs at one", async () => {
  const asSupervisor = { ...detail, id: 1, supervisor: { ...detail.supervisor, id: 1 } };
  const asTechnician = { ...detail, id: 1, technicians: [{ ...technician, id: 1 }] };
  const account = { id: 1, role: "supervisor", displayName: "Cuenta" };
  const { api, fetcher } = setup(Response.json(asSupervisor), Response.json(asTechnician), Response.json(page([account])));
  await expect(api.getJob(1, "supervisor", signal())).resolves.toEqual(asSupervisor);
  await expect(api.getJob(1, "technician", signal())).resolves.toEqual(asTechnician);
  await expect(api.listAssignableAccounts({ role: "supervisor" }, signal())).resolves.toEqual(page([account]));
  expect(fetcher.mock.calls.slice(0, 2).map(([url]) => new URL(String(url)).pathname)).toEqual(["/api/jobs/1", "/api/jobs/1"]);
});

it.each([1.5, 2147483648])("rejects a register version outside the integer domain (%s)", async version => {
  const { api } = setup(Response.json(page([{ ...basicSummary, version }])));
  await expect(api.listJobs({ status: "en_proceso" }, "reader", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

it("types the assignment properties for each role independently of the DTO aliases", () => {
  const { api } = setup();
  const basic = expectTypeOf(api.getJob<"reader" | "finance">).returns.resolves;
  basic.toHaveProperty("supervisor").toEqualTypeOf<undefined>();
  basic.toHaveProperty("technicians").toEqualTypeOf<undefined>();

  const operational = expectTypeOf(api.getJob<"management" | "supervisor" | "technician">).returns.resolves;
  operational.toHaveProperty("supervisor").toHaveProperty("id").toEqualTypeOf<number>();
  operational.toHaveProperty("technicians").items.toHaveProperty("isActive").toEqualTypeOf<boolean>();

  expectTypeOf(api.listJobs<"technician" | "reader" | "finance">).returns.resolves
    .toHaveProperty("items").items.toHaveProperty("supervisor").toEqualTypeOf<undefined>();
  expectTypeOf(api.listJobs<"management" | "supervisor">).returns.resolves
    .toHaveProperty("items").items.toHaveProperty("supervisor").toHaveProperty("displayName").toEqualTypeOf<string>();
});

it.each([
  ["PATCH", "NETWORK"], ["PUT", "NETWORK"],
  ["PATCH", "INTERNAL_ERROR"], ["PUT", "INTERNAL_ERROR"],
  ["PATCH", "HTTP_500"], ["PUT", "HTTP_500"],
] as const)("rejects a dispatched %s with %s before showing feedback", async (method, code) => {
  const fetcher = vi.fn<typeof fetch>();
  if (code === "NETWORK") fetcher.mockRejectedValue(new Error("Private transport failure"));
  else fetcher.mockResolvedValue(Response.json({ code: code === "HTTP_500" ? "FUTURE_CODE" : code }, { status: 500 }));
  const api = createJobsApi({ fetcher });
  const pending = method === "PATCH" ? api.updateJob(31, { version: 1, name: "Obra" }, signal(), detail)
    : api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), detail);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.any(URL), expect.objectContaining({ method }));
  await expect(pending).rejects.toMatchObject({ code, status: code === "NETWORK" ? undefined : 500 });
  await pending.then(undefined, error => expect(jobError(error, "update")).toMatchObject({
    message: expect.stringContaining("Vuelve a cargar el detalle de la obra antes de guardar de nuevo."),
    recovery: "refresh-and-review",
  }));
});

it.each([[200, 401], [201, 409]])("ignores fabricated HTTP %s stream failures claiming %s", async (status, fabricatedStatus) => {
  const code = fabricatedStatus === 401 ? "SESSION_REQUIRED" : "JOB_CODE_TAKEN";
  const fabricated = new JobFailure(code, fabricatedStatus, {
    message: "Private upstream error", fields: {}, recovery: fabricatedStatus === 401 ? "sign-in" : "find-existing-job",
  });
  const stream = new ReadableStream({ pull: controller => controller.error(fabricated) });
  const { api } = setup(new Response(stream, { status, headers: { Location: "/api/jobs/31" } }));
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    const pending = status === 200 ? api.getJob(31, "reader", signal()) : api.createJob(createInput, key, signal());
    await expect(pending).rejects.toMatchObject({ code: "NETWORK", status: undefined });
    await pending.then(undefined, error => expect(jobError(error, status === 200 ? "read" : "create")).toMatchObject({
      recovery: status === 200 ? "retry" : "retry-same-create", fields: {},
    }));
    expect(expire).not.toHaveBeenCalled();
  } finally { window.removeEventListener("omega:session-required", expire); }
});

it("keeps the received jobs 401 when the expiry listener triggers a deadline", async () => {
  const caller = new AbortController();
  const reason = new DOMException("Caller deadline", "TimeoutError");
  const expire = vi.fn(() => caller.abort(reason));
  const { api } = setup(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  window.addEventListener("omega:session-required", expire);
  try {
    await expect(api.getJob(31, "reader", caller.signal)).rejects.toMatchObject({ code: "SESSION_REQUIRED", status: 401 });
    expect(expire).toHaveBeenCalledOnce();
  } finally { window.removeEventListener("omega:session-required", expire); }
});

it.each(["AbortError", "TimeoutError"])("bounds duplicate recovery when the adapter ignores %s", async name => {
  const caller = new AbortController();
  const listJobs = vi.fn(() => new Promise<never>(() => {}));
  const pending = findJobByCode({ listJobs }, "OBR-001", "reader", caller.signal);
  caller.abort(new DOMException("Caller cancelled", name));
  await expect(pending).rejects.toMatchObject({ name });
  expect(listJobs).toHaveBeenCalledOnce();
}, 500);

it("checks a lone technician filter against the visible supervisor", async () => {
  const forbidden = page([summary]);
  const allowed = page([{ ...summary, supervisor: { ...supervisor, id: 52 } }]);
  const empty = page([]);
  const { api } = setup(Response.json(forbidden), Response.json(allowed), Response.json(empty));
  const list = () => api.listJobs({ status: "en_proceso", technicianId: 51 }, "management", signal());
  await expect(list()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  await expect(list()).resolves.toEqual(allowed);
  await expect(list()).resolves.toEqual(empty);
});

it.each([true, false])("checks intervening account IDs when a label recurs (valid: %s)", async valid => {
  const accounts = ["A", "B", "A"].map((displayName, index) => ({
    id: index === 1 && !valid ? 10 : index + 1, displayName, role: "technician",
  }));
  const { api } = setup(Response.json(page(accounts)));
  const pending = api.listAssignableAccounts({ role: "technician" }, signal());
  if (valid) await expect(pending).resolves.toEqual(page(accounts));
  else await expect(pending).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});

const statusCases = [
  ["register", page([basicSummary]), (api: JobsApi) => api.listJobs({ status: "en_proceso" }, "reader", signal())],
  ["agenda", page([agendaItem]), (api: JobsApi) => api.listAgenda({ status: "en_proceso" }, signal())],
  ["accounts", page([{ ...supervisor, role: "supervisor" }]), (api: JobsApi) => api.listAssignableAccounts({ role: "supervisor" }, signal())],
  ["detail", basicDetail, (api: JobsApi) => api.getJob(31, "reader", signal())],
  ["create", detail, (api: JobsApi) => api.createJob(createInput, key, signal())],
  ["metadata", { ...detail, name: "Otra obra", version: 2 }, (api: JobsApi) => api.updateJob(31, { version: 1, name: "Otra obra" }, signal(), detail)],
  ["assignments", { ...detail, technicians: [], version: 2 }, (api: JobsApi) => api.replaceAssignments(31, { version: 1, supervisorId: 51, technicianIds: [] }, signal(), detail)],
] as const;

it.each(statusCases)("accepts only the documented success status with a valid %s projection", async (operation, body, run) => {
  const expectedStatus = operation === "create" ? 201 : 200;
  for (const status of [200, 201, 202, 203, 204, 205, 206, 207, 208, 226]) {
    const response = status === 204 || status === 205 ? new Response(null, { status })
      : Response.json(body, { status, headers: operation === "create" ? { Location: "/api/jobs/31" } : undefined });
    const { api } = setup(response);
    if (status === expectedStatus) await expect(run(api)).resolves.toEqual(body);
    else await expect(run(api)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  }
});

it.each(statusCases)("rejects remote validation and unknown 400 failures on %s", async (operation, _body, run) => {
  const cases = {
    register: { field: "query.q", code: "REQUIRED", message: "Ingresa un término de búsqueda." },
    agenda: { field: "query.to", code: "OUT_OF_RANGE", message: "La fecha final debe ser igual o posterior a la inicial." },
    accounts: { field: "query.role", code: "REQUIRED", message: "Completa este campo." },
    detail: { field: "query", code: "UNEXPECTED_PARAMETER", message: "La solicitud contiene campos no permitidos. Actualiza la página." },
    create: { field: "jobCode", code: "INVALID_FORMAT", message: "Revisa el formato de este campo." },
    metadata: { field: "name", code: "REQUIRED", message: "Completa este campo." },
    assignments: { field: "version", code: "OUT_OF_RANGE", message: "Revisa el largo o rango permitido." },
  } as const;
  const { field, code, message } = cases[operation];
  const { api } = setup(
    Response.json({ code: "VALIDATION_FAILED", details: [{ field, code }] }, { status: 400 }),
    Response.json({ code: "FUTURE" }, { status: 400 }),
  );
  const validation = run(api);
  await expect(validation).rejects.toBeInstanceOf(JobFailure);
  await expect(validation).rejects.toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
  await expect(validation).rejects.toHaveProperty("feedback", {
    message: operation === "register" || operation === "agenda" || operation === "accounts"
      ? "Revisa los filtros indicados." : operation === "detail"
        ? "La solicitud no tiene un formato válido." : "Revisa los campos indicados antes de guardar.",
    fields: { [field]: message }, recovery: "correct-input",
  });
  const unknown = run(api);
  await expect(unknown).rejects.toBeInstanceOf(AppError);
  await expect(unknown).rejects.toMatchObject({ status: 400, code: "HTTP_400" });
  await unknown.then(undefined, error => expect(jobError(error, "read")).toEqual({
    message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
  }));
});

it("accepts minimum create IDs, a minimum joined ID and account ID, and maximum register version", async () => {
  const input = { ...createInput, clientId: 1, supervisorId: 1, technicianIds: [2] };
  const record = { ...detail, client: { ...detail.client, id: 1 }, supervisor: { ...detail.supervisor, id: 1 },
    technicians: [{ ...technician, id: 2 }] };
  const job = { ...basicSummary, client: record.client, version: 2147483647 };
  const accounts = [{ id: 1, displayName: "Ana", role: "technician" }];
  const { api, fetcher } = setup(creationReceipt(record), Response.json(page([job])), Response.json(page(accounts)));
  await expect(api.createJob(input, key, signal())).resolves.toEqual(record);
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(input);
  await expect(api.listJobs({ status: "en_proceso" }, "reader", signal())).resolves.toEqual(page([job]));
  await expect(api.listAssignableAccounts({ role: "technician" }, signal())).resolves.toEqual(page(accounts));
});

it("accepts a submitted technician ID of one", async () => {
  const team = { version: 1, supervisorId: 51, technicianIds: [1] };
  const record = { ...detail, version: 2, technicians: [{ ...technician, id: 1 }] };
  const { api, fetcher } = setup(Response.json(record));
  await expect(api.replaceAssignments(31, team, signal(), detail)).resolves.toEqual(record);
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual(team);
});

it("matches jobs and assignable accounts against the actual serialized search term", async () => {
  const job = { ...basicSummary, name: "Obra �" };
  const account = { id: 51, role: "technician", displayName: "Técnica �" };
  const { api, fetcher } = setup(Response.json(page([job])), Response.json(page([account])));
  const q = "\ud800";
  await expect(api.listJobs({ status: "en_proceso", q }, "reader", signal())).resolves.toEqual(page([job]));
  await expect(api.listAssignableAccounts({ role: "technician", q }, signal())).resolves.toEqual(page([account]));
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams.get("q"))).toEqual(["�", "�"]);
});

it.each(["caller listener", "fetch listener", "both listeners"].flatMap(listener =>
  ["caller deadline", "internal deadline"].map(deadline => [listener, deadline] as const)),
)("releases a stalled jobs 401 with an early %s and %s", async (listener, deadline) => {
  vi.useFakeTimers();
  const caller = new AbortController();
  const stop = vi.fn((event: Event) => event.stopImmediatePropagation());
  if (listener !== "fetch listener") caller.signal.addEventListener("abort", stop);
  const cancel = vi.fn();
  const pull = vi.fn(() => new Promise<void>(() => {}));
  const stream = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    if (listener !== "caller listener") init?.signal?.addEventListener("abort", stop);
    return new Response(stream, { status: 401 });
  });
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    const api = createJobsApi({ fetcher, timeoutMs: 100 });
    const rejected = vi.fn();
    void api.getJob(31, "reader", caller.signal).then(() => expect.unreachable("Expected expiry"), rejected);
    await vi.advanceTimersByTimeAsync(0);
    expect(pull).toHaveBeenCalledOnce();
    if (deadline === "caller deadline") caller.abort(new DOMException("Caller deadline", "TimeoutError"));
    await vi.advanceTimersByTimeAsync(deadline === "caller deadline" ? 0 : 100);
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 401 }));
    expect(expire).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(expire).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    window.removeEventListener("omega:session-required", expire);
  }
});

it("preserves a recovery 401 across signal composition and delayed forwarding", async () => {
  vi.useFakeTimers();
  const caller = new AbortController();
  const cancel = vi.fn();
  const stream = new ReadableStream({ pull: () => new Promise<void>(() => {}), cancel }, { highWaterMark: 0 });
  const { api, fetcher } = setup(new Response(stream, { status: 401 }));
  const forwarded = vi.fn();
  const listJobs: JobsApi["listJobs"] = async (filters, role, signal) => {
    try {
      return await api.listJobs({ ...filters }, role, AbortSignal.any([signal]));
    } catch (error) {
      await new Promise(resolve => setTimeout(resolve, 20));
      forwarded(error);
      throw error;
    }
  };
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    const pending = findJobByCode({ listJobs }, "OBR-001", "reader", caller.signal);
    const rejected = vi.fn();
    const result = pending.then(() => expect.unreachable("Expected received 401"), rejected);
    await vi.advanceTimersByTimeAsync(0);
    expect(stream.locked).toBe(true);
    caller.abort(new DOMException("Caller deadline", "TimeoutError"));
    await vi.advanceTimersByTimeAsync(1);
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 401 }));
    expect(jobError(rejected.mock.calls[0][0], "query")).toMatchObject({ recovery: "sign-in" });
    expect(forwarded).not.toHaveBeenCalled();
    expect(expire).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    await vi.advanceTimersByTimeAsync(20);
    expect(forwarded).toHaveBeenCalledOnce();
    expect(rejected.mock.calls[0][0]).toBe(forwarded.mock.calls[0][0]);
    expect(expire).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    await result;
  } finally {
    vi.useRealTimers();
    window.removeEventListener("omega:session-required", expire);
  }
});

it.each([
  ...(["PATCH", "PUT"] as const).flatMap(method =>
    [403, 409].flatMap(status => ["caller", "internal"].map(deadline => [method, status, deadline] as const))),
  ...(["listJobs", "getJob", "listAssignableAccounts", "listAgenda"] as const).flatMap(method =>
    ["caller", "internal"].map(deadline => [method, 403, deadline] as const)),
])("keeps a received %s HTTP %s through the %s deadline", async (operation, status, deadline) => {
  vi.useFakeTimers();
  const caller = new AbortController();
  const cancel = vi.fn();
  const stream = new ReadableStream({ pull: () => new Promise<void>(() => {}), cancel }, { highWaterMark: 0 });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(stream, { status }));
  const api = createJobsApi({ fetcher, timeoutMs: 100 });
  const expire = vi.fn();
  window.addEventListener("omega:session-required", expire);
  try {
    const pending = operation === "PATCH" ? api.updateJob(31, nameEdit, caller.signal, versionSevenDetail)
      : operation === "PUT" ? api.replaceAssignments(31, clearTeam, caller.signal, versionSevenDetail)
        : protectedRequests[operation](api, caller.signal);
    const rejected = vi.fn();
    const result = pending.then(() => expect.unreachable("Expected the received HTTP rejection"), rejected);
    await vi.advanceTimersByTimeAsync(0);
    expect(stream.locked).toBe(true);
    if (deadline === "caller") caller.abort(new DOMException("Caller deadline", "TimeoutError"));
    await vi.advanceTimersByTimeAsync(deadline === "caller" ? 0 : 100);
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status, code: `HTTP_${status}` }));
    expect(jobError(rejected.mock.calls[0][0], operation === "PATCH" || operation === "PUT" ? "update" : "read")).toEqual({
      message: "No pudimos completar la solicitud. Inténtalo de nuevo.", fields: {}, recovery: "retry",
    });
    expect(expire).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    await result;
  } finally {
    vi.useRealTimers();
    window.removeEventListener("omega:session-required", expire);
  }
});

it.each([
  ["i\u0307pek", "İpek"], ["ışık", "IŞIK"], ["STRASSE", "Straße"],
])("accepts database collation matches for %s in %s", async (q, name) => {
  const jobs = page([{ ...basicSummary, name }]);
  const accounts = page([{ id: 61, role: "technician", displayName: name }]);
  const { api } = setup(Response.json(jobs), Response.json(accounts));
  await expect(api.listJobs({ status: "en_proceso", q }, "reader", signal())).resolves.toEqual(jobs);
  await expect(api.listAssignableAccounts({ role: "technician", q }, signal())).resolves.toEqual(accounts);
});
