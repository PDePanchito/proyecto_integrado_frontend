import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, matchesGlob, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { accountIds as a, clientIds as c, createV1Seed, jobIds as j } from "./job.fixtures";
import { createJobsMockFetch, createJobsMockHandler, isJobsMockPath, type JobsMockOptions } from "./job-mock";
import { createJobMockStore, type MockActor } from "./job-store";

const origin = "https://omega.example.test";
const jobs = "/api/jobs";
const one = `${jobs}/${j["OBR-001"]}`;
const two = `${jobs}/${j["OBR-002"]}`;
const agenda = "/api/agenda";
const accounts = `${jobs}/assignable-accounts`;
const key = "a49ad44c-5129-473f-8027-0785b9298cf1";
const secondKey = "b49ad44c-5129-473f-8027-0785b9298cf1";
const roles = {
  management: { role: "management", accountId: a["gerencia.demo"] },
  finance: { role: "finance", accountId: a["finanzas.demo"] },
  warehouse: { role: "warehouse", accountId: a["bodega.demo"] },
  supervisor: { role: "supervisor", accountId: a["supervisor.demo"] },
  technician: { role: "technician", accountId: a["tecnico.demo"] },
  reader: { role: "reader", accountId: a["consulta.demo"] },
  anonymous: null,
} as const satisfies Record<string, MockActor | null>;
const create = {
  jobCode: "OBR-NEW", name: "Obra Demo", location: "Chillán", clientId: c["CLI-01"],
  startDate: "2026-11-23", endDate: "2026-12-04", supervisorId: a["supervisor.demo"],
  technicianIds: [a["tecnico.demo"], a["tecnico2.demo"]],
};
const patch = { version: 1, location: "San Carlos" };
const put = { version: 1, supervisorId: a["supervisor2.demo"], technicianIds: [] };
const writeHeaders = {
  Origin: origin, "X-Omega-Request": "1", "Content-Type": "application/json", "Idempotency-Key": key,
};

function setup(actor: MockActor | null = roles.management, options: Partial<JobsMockOptions> = {}) {
  const store = options.store ?? createJobMockStore();
  const handler = createJobsMockHandler({ allowedOrigin: origin, resolveActor: () => actor, store, ...options });
  const send = (path: string, method = "GET", body?: unknown, overrides: Record<string, string | null | undefined> = {}) => {
    const headers = new Headers(method === "GET" ? {} : writeHeaders);
    for (const [name, value] of Object.entries(overrides)) {
      if (value === null) headers.delete(name);
      else if (value !== undefined) headers.set(name, value);
    }
    return handler(new Request(origin + path, {
      method, headers, body: typeof body === "string" ? body : JSON.stringify(body),
    }));
  };
  return { store, handler, send };
}

async function read(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Content-Type")).toBe("application/json");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.has("Set-Cookie")).toBe(false);
  return response.json();
}

async function error(pending: Promise<Response>, status: number, code: string) {
  const response = await pending;
  expect(response.headers.has("Location")).toBe(false);
  expect(await read(response, status)).toEqual({ code });
}

async function validation(pending: Promise<Response>, field: string, code: string) {
  expect(await read(await pending, 400)).toEqual({ code: "VALIDATION_FAILED", details: [{ field, code }] });
}

const matchingIds = [j["OBR-001"], j["OBR-003"]];
describe.each(Object.entries(roles))("%s raw operation matrix", (role, actor) => {
  const scoped = role === "supervisor" || role === "technician";
  const readable = scoped || ["management", "finance", "reader"].includes(role);
  const canManage = role === "management";
  const deny = (pending: Promise<Response>) => error(pending, actor ? 403 : 401, actor ? "FORBIDDEN" : "SESSION_REQUIRED");

  it("lists only the allowed projections and totals", async () => {
    const response = setup(actor).send(jobs);
    if (!readable) return deny(response);
    const body = await read(await response, 200);
    expect(body).toMatchObject({ total: scoped ? 2 : 3, limit: 20, offset: 0 });
    expect(body.items.map((job: { id: number }) => job.id)).toEqual(scoped ? matchingIds :
      [j["OBR-001"], j["OBR-002"], j["OBR-003"]]);
    for (const item of body.items) {
      expect(Object.keys(item).sort()).toEqual([
        "id", "jobCode", "name", "location", "client", "startDate", "endDate", "status", "budget", "version",
        ...((canManage || role === "supervisor") ? ["supervisor"] : []),
      ].sort());
    }
  });

  it("reads detail only when allowed, never leaking the team to a basic reader", async () => {
    const response = setup(actor).send(one);
    if (!readable) return deny(response);
    const body = await read(await response, 200);
    expect(body).toMatchObject({ id: j["OBR-001"], budget: null, closedAt: null, version: 1 });
    if (scoped || canManage) {
      expect(body.supervisor).toEqual({
        id: a["supervisor.demo"], role: "supervisor", isActive: true, displayName: "Supervisora Demo Uno",
      });
      expect(body.technicians).toHaveLength(1);
    } else {
      expect(body).not.toHaveProperty("supervisor");
      expect(body).not.toHaveProperty("technicians");
    }
    expect(JSON.stringify(body)).not.toContain("username");
  });

  it("gates the assignable accounts collection", async () => {
    const response = setup(actor).send(`${accounts}?role=supervisor`);
    if (!canManage) return deny(response);
    expect(await read(await response, 200)).toEqual({
      items: [
        { id: a["supervisor2.demo"], displayName: "Supervisor Demo Dos", role: "supervisor" },
        { id: a["supervisor.demo"], displayName: "Supervisora Demo Uno", role: "supervisor" },
      ], total: 2, limit: 20, offset: 0,
    });
  });

  it("gates agenda and excludes operational detail", async () => {
    const response = setup(actor).send(agenda);
    if (!scoped && !canManage) return deny(response);
    const body = await read(await response, 200);
    expect(body.total).toBe(scoped ? 1 : 2);
    expect(body.items[0]).toEqual({
      id: j["OBR-001"], jobCode: "OBR-001", name: "Mantención de cámara de frío N.° 1 (demo)",
      location: "Camino Demo km 3, Chillán", client: { id: c["CLI-01"], name: "Agrícola Los Aromos Demo SpA" },
      startDate: "2026-11-23", endDate: "2026-12-04", status: "en_proceso",
    });
  });

  it.each([
    ["POST", jobs, create, 201, { name: create.name, status: "en_proceso", version: 1 }],
    ["PATCH", one, patch, 200, { location: patch.location, version: 2 }],
    ["PUT", `${one}/assignments`, put, 200, { supervisor: { id: put.supervisorId }, technicians: [], version: 2 }],
  ] as const)("gates %s and returns its detail", async (method, path, input, status, fields) => {
    const pending = setup(actor).send(path, method, input);
    if (!canManage) return deny(pending);
    const response = await pending;
    const body = await read(response, status);
    expect(body).toMatchObject(fields);
    expect(response.headers.get("Location")).toBe(status === 201 ? `${jobs}/${body.id}` : null);
  });
});

describe("transport and routing", () => {
  it("matches only D3 path shapes, including malformed ID segments", () => {
    for (const path of [jobs, accounts, agenda, one, `${one}/assignments`, `${jobs}/bad`]) {
      expect(isJobsMockPath(path)).toBe(true);
    }
    for (const path of ["/api/clients", `${one}/close`, `${one}/costs`, `${jobs}/`, `${agenda}/`]) {
      expect(isJobsMockPath(path)).toBe(false);
    }
  });

  it.each([
    [jobs, "HEAD"], [agenda, "POST"], [one, "DELETE"], [`${one}/assignments`, "GET"],
    [`${one}/close`, "POST"], [`${one}/costs`, "GET"], ["/api/clients", "GET"],
  ])("returns a safe unmatched response for %s %s without resolving a session", async (path, method) => {
    const resolveActor = vi.fn();
    await error(setup(null, { resolveActor }).send(path, method), 404, "NOT_FOUND");
    expect(resolveActor).not.toHaveBeenCalled();
  });

  it.each(Object.entries(roles))("dispatches account lookup paths by method for %s", async (role, actor) => {
    const resolveActor = vi.fn(() => actor);
    const { send } = setup(actor, { resolveActor });
    const [status, code] = role === "management" ? [404, "NOT_FOUND"] as const
      : actor ? [403, "FORBIDDEN"] as const : [401, "SESSION_REQUIRED"] as const;
    await Promise.all([
      error(send(accounts, "PATCH", patch), status, code),
      error(send(accounts + "/assignments", "PUT", put), status, code),
      ...["PUT", "POST", "DELETE"].map(method => error(send(accounts, method), 404, "NOT_FOUND")),
    ]);
    expect(resolveActor).toHaveBeenCalledTimes(2);
  });

  it.each([
    [jobs, "POST", create], [one, "PATCH", patch], [`${one}/assignments`, "PUT", put],
  ] as const)("enforces transport and authorization order on %s %s", async (path, method, body) => {
    const resolveActor = vi.fn(() => null);
    const { send } = setup(null, { resolveActor });
    const wrongOrigin = { Origin: origin + "/" };
    for (const overrides of [
      { "Content-Type": null }, { "Content-Type": "application/merge-patch+json" },
      { "Content-Type": "application/json; charset=iso-8859-1" }, { "Content-Encoding": "gzip" },
    ]) {
      await error(send(path, method, " ".repeat(102401), { ...wrongOrigin, ...overrides }), 415, "UNSUPPORTED_MEDIA_TYPE");
    }
    await error(send(path, method, " ".repeat(102401), wrongOrigin), 413, "PAYLOAD_TOO_LARGE");
    for (const overrides of [wrongOrigin, { Origin: null }, { Origin: origin + ":444" },
      { "X-Omega-Request": null }, { "X-Omega-Request": "0" }]) {
      await error(send(path, method, "{", overrides), 403, "REQUEST_ORIGIN_REJECTED");
    }
    expect(resolveActor).not.toHaveBeenCalled();
    await error(send(path, method, "{"), 401, "SESSION_REQUIRED");
    await error(setup(roles.warehouse).send(path, method, "{"), 403, "FORBIDDEN");
    await error(setup().send(path, method, "{"), 400, "BAD_REQUEST");
    await error(setup().send(path, method), 400, "BAD_REQUEST");
    await read(await setup().send(path, method, body, {
      "Content-Type": 'Application/JSON; Charset="UTF-8"', "Content-Encoding": "Identity",
    }), method === "POST" ? 201 : 200);
  });

  it.each([
    ["matching context", undefined, { origin }, 201],
    ["mismatched context", undefined, { origin: origin + ":444" }, 403],
    ["context without an origin", undefined, {}, 403],
    ["matching header over mismatched context", origin, { origin: origin + ":444" }, 201],
    ["mismatched header over matching context", origin + ":444", { origin }, 403],
    ["empty header over matching context", "", { origin }, 403],
    ["no header or context", undefined, undefined, 403],
  ] as const)("validates write origin with %s", async (_case, headerOrigin, context, status) => {
    const { handler } = setup();
    const headers = new Headers(writeHeaders);
    if (headerOrigin === undefined) headers.delete("Origin");
    else headers.set("Origin", headerOrigin);
    const pending = handler(new Request(origin + jobs, { method: "POST", headers, body: JSON.stringify(create) }), context);
    if (status === 403) await error(pending, status, "REQUEST_ORIGIN_REJECTED");
    else expect(await read(await pending, status)).toMatchObject({ jobCode: create.jobCode });
  });

  it("limits UTF-8 bytes inclusively even without Content-Length", async () => {
    const body = JSON.stringify({ ...create, name: "😀" });
    const boundary = body.padEnd(body.length + 102400 - new TextEncoder().encode(body).length);
    await read(await setup().send(jobs, "POST", boundary, { "Content-Type": "application/json; charset=utf-8" }), 201);
    await error(setup().send(jobs, "POST", boundary + " "), 413, "PAYLOAD_TOO_LARGE");
    const { handler } = setup();
    await error(handler(new Request(origin + jobs, { method: "POST", headers: writeHeaders, body: Uint8Array.of(255) })), 400, "BAD_REQUEST");
    await error(handler(new Request(origin + jobs, { method: "POST", body: Uint8Array.of(255) })), 415, "UNSUPPORTED_MEDIA_TYPE");
  });

  it("rejects 102,401 accumulated bytes across two upload chunks", async () => {
    const { handler } = setup();
    const upload = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(51_200));
        controller.enqueue(new Uint8Array(51_201));
        controller.close();
      },
    });
    const init = { method: "POST", headers: writeHeaders, body: upload, duplex: "half" as const };
    await error(handler(new Request(origin + jobs, init)), 413, "PAYLOAD_TOO_LARGE");
  });

  it("rejects reported GET bodies without attempting to read them", async () => {
    const { handler } = setup();
    for (const headers of [{ "Content-Length": "20" }, { "Transfer-Encoding": "chunked" }] as HeadersInit[]) {
      const request = new Request(origin + jobs, { headers });
      const text = vi.spyOn(request, "text");
      await validation(handler(request), "body", "UNEXPECTED_PARAMETER");
      expect(request.bodyUsed).toBe(false);
      expect(text).not.toHaveBeenCalled();
    }
    const get = new Request(origin + jobs);
    const getReader = vi.fn();
    vi.spyOn(get, "body", "get").mockReturnValue({ getReader } as unknown as ReadableStream);
    await validation(handler(get), "body", "UNEXPECTED_PARAMETER");
    expect(getReader).not.toHaveBeenCalled();
    await read(await setup().send(jobs, "GET", undefined, { "Content-Length": "0" }), 200);
  });

  it("rejects an inactive account, including one with a management session", async () => {
    const { store, send } = setup();
    store.fixtures.deactivateAccount(a["gerencia.demo"]);
    await error(send(one), 401, "SESSION_REQUIRED");
    await error(send(jobs, "POST", create), 401, "SESSION_REQUIRED");
  });

  it("checks operation permission before path syntax and record scope before inputs", async () => {
    for (const id of ["0", "007", "2147483648", "-1", "1.2", "%38", "x", "2147483647"]) {
      const path = `${jobs}/${id}`;
      await error(setup().send(path), 404, "NOT_FOUND");
      await error(setup().send(path, "PATCH", "{"), 404, "NOT_FOUND");
      await error(setup().send(`${path}/assignments`, "PUT", put), 404, "NOT_FOUND");
      await error(setup(roles.warehouse).send(path), 403, "FORBIDDEN");
      await error(setup(roles.finance).send(path, "PATCH", patch), 403, "FORBIDDEN");
      await error(setup(roles.technician).send(`${path}/assignments`, "PUT", put), 403, "FORBIDDEN");
    }
    for (const actor of [roles.supervisor, roles.technician]) {
      await error(setup(actor).send(two + "?extra=1"), 404, "NOT_FOUND");
    }
    const seed = createV1Seed();
    seed.jobs[0].id = 2147483647;
    expect(await read(await setup(roles.management, { store: createJobMockStore(seed) }).send(`${jobs}/2147483647`), 200))
      .toMatchObject({ id: 2147483647 });
  });

  it("rejects a leading zero even when the unpadded job ID exists", async () => {
    const { send } = setup();
    await read(await send(one), 200);
    await error(send(`${jobs}/0${j["OBR-001"]}`), 404, "NOT_FOUND");
  });

  it("rejects every query on detail and mutations", async () => {
    const { send } = setup();
    for (const [method, path, body] of [
      ["GET", one, undefined], ["POST", jobs, create], ["PATCH", one, patch], ["PUT", `${one}/assignments`, put],
    ] as const) {
      await validation(send(path + "?limit=1", method, body), "query", "UNEXPECTED_PARAMETER");
    }
  });

  it("masks exceptions from actor resolution and from the store", async () => {
    const explode = () => { throw new Error("diagnóstico privado"); };
    await error(setup(null, { resolveActor: explode }).send(jobs), 500, "INTERNAL_ERROR");
    const store = createJobMockStore(undefined, { now: explode });
    await error(setup(roles.management, { store }).send(jobs, "POST", create), 500, "INTERNAL_ERROR");
    const seed = createV1Seed();
    seed.jobs[0].version = 2147483647;
    await error(setup(roles.management, { store: createJobMockStore(seed) }).send(one, "PATCH", {
      ...patch, version: 2147483647,
    }), 500, "INTERNAL_ERROR");
  });
});

describe("independent JSON validation", () => {
  it.each([
    ["jobCode", undefined, "REQUIRED"], ["jobCode", " ", "REQUIRED"], ["jobCode", null, "INVALID_TYPE"],
    ["jobCode", "obr-1", "INVALID_FORMAT"], ["jobCode", "A.b", "INVALID_FORMAT"], ["jobCode", "_OBR", "INVALID_FORMAT"],
    ["jobCode", "A".repeat(41), "INVALID_FORMAT"],
    ["name", undefined, "REQUIRED"], ["name", null, "REQUIRED"], ["name", " ", "REQUIRED"],
    ["name", 1, "INVALID_TYPE"], ["name", "A\u007fB", "INVALID_FORMAT"], ["name", "A".repeat(201), "OUT_OF_RANGE"],
    ["name", "😀".repeat(100) + "A", "OUT_OF_RANGE"],
    ["location", undefined, "REQUIRED"], ["location", null, "REQUIRED"], ["location", "", "REQUIRED"],
    ["location", "x".repeat(501), "OUT_OF_RANGE"],
    ["description", 1, "INVALID_TYPE"], ["description", "x".repeat(501), "OUT_OF_RANGE"],
    ["description", "a\tb", "INVALID_FORMAT"],
    ["clientId", undefined, "REQUIRED"], ["clientId", "467", "INVALID_TYPE"], ["clientId", null, "INVALID_TYPE"],
    ["clientId", 0, "OUT_OF_RANGE"], ["clientId", 2147483648, "OUT_OF_RANGE"], ["clientId", 1.5, "OUT_OF_RANGE"],
    ["clientId", 2147483647, "OUT_OF_RANGE"],
    ["startDate", undefined, "REQUIRED"], ["startDate", " 2026-11-23", "INVALID_FORMAT"],
    ["startDate", "0000-01-01", "INVALID_FORMAT"], ["startDate", "1900-02-29", "INVALID_FORMAT"],
    ["startDate", "2100-13-01", "INVALID_FORMAT"], ["startDate", "2024-02-00", "INVALID_FORMAT"],
    ["startDate", "2024-2-09", "INVALID_FORMAT"], ["startDate", null, "INVALID_TYPE"],
    ["endDate", "2026-11-22", "OUT_OF_RANGE"],
    ["supervisorId", undefined, "REQUIRED"], ["supervisorId", null, "INVALID_TYPE"], ["supervisorId", 999, "OUT_OF_RANGE"],
    ["supervisorId", a["gerencia.demo"], "OUT_OF_RANGE"],
    ["technicianIds", null, "INVALID_TYPE"], ["technicianIds", {}, "INVALID_TYPE"],
    ["technicianIds", Array(101).fill(1), "OUT_OF_RANGE"],
  ])("rejects create %s=%j as %s", async (field, value, code) => {
    await validation(setup().send(jobs, "POST", { ...create, [field]: value }), String(field), String(code));
  });

  it.each([
    [[null], "technicianIds.0", "INVALID_TYPE"],
    [[2147483648], "technicianIds.0", "OUT_OF_RANGE"],
    [[a["tecnico.inactivo.demo"]], "technicianIds.0", "OUT_OF_RANGE"],
    [[a["tecnico.demo"], a["tecnico.demo"]], "technicianIds.1", "DUPLICATE"],
    [[a["tecnico.demo"], a["supervisor.demo"], a["supervisor.demo"]], "technicianIds.1", "OUT_OF_RANGE"],
  ])("reports technician array %j at the failing original slot", async (technicianIds, field, code) => {
    const { send } = setup();
    await validation(send(jobs, "POST", { ...create, technicianIds }), field, code);
    await validation(send(`${one}/assignments`, "PUT", { ...put, supervisorId: create.supervisorId, technicianIds }), field, code);
  });

  it.each([
    [null, "INVALID_TYPE"], [[], "INVALID_TYPE"], ["42", "INVALID_TYPE"],
    [{ status: "en_proceso" }, "UNEXPECTED_PARAMETER"], [{ budgetId: null }, "UNEXPECTED_PARAMETER"],
    [{ closedAt: null }, "UNEXPECTED_PARAMETER"], [{ id: 1 }, "UNEXPECTED_PARAMETER"],
    ['{"__proto__":{}}', "UNEXPECTED_PARAMETER"],
  ])("rejects a non-object or non-strict body %j", async (body, code) => {
    await validation(setup().send(jobs, "POST", body), "body", code);
  });

  it.each([
    [null, "REQUIRED"], ["", "REQUIRED"], ["bad", "INVALID_FORMAT"], [`${key},${secondKey}`, "INVALID_FORMAT"],
  ])("requires a single UUID header (%s)", async (value, code) => {
    await validation(setup().send(jobs, "POST", create, { "Idempotency-Key": value }), "Idempotency-Key", code);
  });

  it.each([
    { jobCode: " Z ", name: " N ", location: " L ", startDate: "0001-01-01", endDate: "9999-12-31", description: null },
    { jobCode: "Z" + "_".repeat(39), name: "😀".repeat(100), location: "L".repeat(500), description: "d".repeat(500),
      startDate: "2000-02-29", endDate: "2024-02-29" },
    { jobCode: "OBR-0_1", name: "N".repeat(200), location: "😀".repeat(250), description: " \t " },
    { description: undefined },
  ])("accepts normalized boundary input %j", async fields => {
    await expect(read(await setup().send(jobs, "POST", { ...create, ...fields, technicianIds: undefined }), 201))
      .resolves.toMatchObject({ technicians: [], name: fields.name?.trim() ?? create.name,
        description: fields.description?.trim() || null });
  });

  it("accepts 100 distinct technicians", async () => {
    const seed = createV1Seed();
    const ids = Array.from({ length: 100 }, (_, i) => 3000 + i);
    seed.accounts.push(...ids.map(id => ({ id, username: `tecnico-${id}`, displayName: "Técnico Demo",
      role: "technician" as const, isActive: true })));
    const { send } = setup(roles.management, { store: createJobMockStore(seed) });
    const body = await read(await send(jobs, "POST", { ...create, technicianIds: ids.slice().reverse() }), 201);
    expect(body.technicians.map(({ id }: { id: number }) => id)).toEqual(ids);
  });

  it.each([
    [{ version: 1 }, "body", "REQUIRED"], [{ name: "Demo" }, "version", "REQUIRED"],
    [{ ...patch, version: null }, "version", "INVALID_TYPE"], [{ ...patch, version: "1" }, "version", "INVALID_TYPE"],
    [{ ...patch, version: 0 }, "version", "OUT_OF_RANGE"], [{ ...patch, version: 2147483648 }, "version", "OUT_OF_RANGE"],
    [{ ...patch, version: 1.2 }, "version", "OUT_OF_RANGE"],
    [{ ...patch, jobCode: "Z" }, "body", "UNEXPECTED_PARAMETER"], [{ ...patch, status: "en_proceso" }, "body", "UNEXPECTED_PARAMETER"],
    [{ ...patch, supervisorId: a["supervisor.demo"] }, "body", "UNEXPECTED_PARAMETER"],
    [{ version: 1, name: null }, "name", "REQUIRED"], [{ version: 1, location: " " }, "location", "REQUIRED"],
    [{ version: 1, startDate: "2027-01-01" }, "endDate", "OUT_OF_RANGE"],
    [{ version: 1, endDate: "2026-10-01" }, "endDate", "OUT_OF_RANGE"],
  ])("rejects invalid PATCH %j", async (body, field, code) => {
    await validation(setup().send(one, "PATCH", body), field, code);
  });

  it("applies only PATCH metadata and clears or preserves description as requested", async () => {
    const { send } = setup();
    const fields = { name: "Demo", location: "Ñuble", description: "Descripción demo", clientId: c["CLI-03"],
      startDate: "2026-01-01", endDate: "2026-01-02" };
    const changed = await read(await send(two, "PATCH", { version: 1, ...fields }), 200);
    const { clientId, ...rest } = fields;
    expect(changed).toMatchObject({ ...rest, client: { id: clientId }, version: 2 });
    expect(await read(await send(two, "PATCH", { version: 2, name: " Demo " }), 200)).toEqual(changed);
    const cleared = await read(await send(two, "PATCH", { version: 2, description: "  " }), 200);
    expect(cleared).toMatchObject({ description: null, version: 3 });
    expect(await read(await send(two, "PATCH", { version: 3, description: null }), 200)).toEqual(cleared);
  });

  it.each([
    ["version", undefined, "REQUIRED"], ["supervisorId", undefined, "REQUIRED"],
    ["supervisorId", null, "INVALID_TYPE"], ["technicianIds", undefined, "REQUIRED"],
    ["technicianIds", null, "INVALID_TYPE"],
  ])("requires PUT %s", async (field, value, code) => {
    await validation(setup().send(`${one}/assignments`, "PUT", { ...put, [field]: value }), field, code);
  });

  it("rejects status on an otherwise valid assignment PUT", async () => {
    await validation(setup().send(`${one}/assignments`, "PUT", { ...put, status: "en_proceso" }),
      "body", "UNEXPECTED_PARAMETER");
  });

  it("allows only one effective PATCH or PUT at the same version", async () => {
    const { send } = setup();
    const results = await Promise.all([send(one, "PATCH", patch), send(`${one}/assignments`, "PUT", put)]);
    const winner = await read(results.find(result => result.status === 200)!, 200);
    await error(Promise.resolve(results.find(result => result.status === 409)!), 409, "VERSION_CONFLICT");
    expect(winner.version).toBe(2);
    expect(await read(await send(one), 200)).toEqual(winner);
  });
});

describe("independent query validation and filtering", () => {
  it.each([
    [jobs, "sort=asc", "query", "UNEXPECTED_PARAMETER"], [jobs, "limit[x]=2", "query", "UNEXPECTED_PARAMETER"],
    [jobs, "page=2", "query", "UNEXPECTED_PARAMETER"], [agenda, "clientId=467", "query", "UNEXPECTED_PARAMETER"],
    [accounts, "role=supervisor&status=en_proceso", "query", "UNEXPECTED_PARAMETER"],
    [jobs, "limit=1&limit=2", "query.limit", "INVALID_TYPE"], [jobs, "limit=0", "query.limit", "OUT_OF_RANGE"],
    [jobs, "limit=101", "query.limit", "OUT_OF_RANGE"], [jobs, "offset=-1", "query.offset", "INVALID_FORMAT"],
    [jobs, "offset=2147483648", "query.offset", "OUT_OF_RANGE"],
    [jobs, "limit=%2B1", "query.limit", "INVALID_FORMAT"], [jobs, "limit=1.5", "query.limit", "INVALID_FORMAT"],
    [jobs, "clientId=", "query.clientId", "INVALID_FORMAT"], [jobs, "clientId=0", "query.clientId", "OUT_OF_RANGE"],
    [jobs, "status=FINALIZADA", "query.status", "INVALID_FORMAT"], [jobs, "status=finalizada&status=finalizada", "query.status", "INVALID_TYPE"],
    [jobs, "q=%20", "query.q", "REQUIRED"], [jobs, "q=a%00b", "query.q", "INVALID_FORMAT"],
    [jobs, "q=" + "a".repeat(101), "query.q", "OUT_OF_RANGE"],
    [accounts, "role=technician&q=" + "😀".repeat(50) + "x", "query.q", "OUT_OF_RANGE"],
    [accounts, "", "query.role", "REQUIRED"], [accounts, "role=management", "query.role", "INVALID_FORMAT"],
    [accounts, "role=supervisor&role=technician", "query.role", "INVALID_TYPE"],
    [agenda, "from=2024-02-29&to=2024-02-28", "query.to", "OUT_OF_RANGE"],
    [agenda, "to=2026-02-29", "query.to", "INVALID_FORMAT"],
    [agenda, "accountId=0", "query.accountId", "OUT_OF_RANGE"],
    [agenda, "accountId=" + a["tecnico.inactivo.demo"], "query.accountId", "OUT_OF_RANGE"],
    [agenda, "accountId=" + a["gerencia.demo"], "query.accountId", "OUT_OF_RANGE"],
    [agenda, "accountId=2147483647", "query.accountId", "OUT_OF_RANGE"],
  ])("rejects %s?%s at %s", async (path, query, field, code) => {
    await validation(setup().send(path + "?" + query), field, code);
  });

  it("checks role-restricted filter presence before validating the value", async () => {
    for (const actor of [roles.finance, roles.reader, roles.supervisor, roles.technician]) {
      for (const filter of ["supervisorId", "technicianId"]) {
        await error(setup(actor).send(`${jobs}?${filter}=bad&${filter}=also-bad`), 403, "FORBIDDEN");
      }
    }
    for (const actor of [roles.supervisor, roles.technician]) {
      await error(setup(actor).send(`${agenda}?accountId=${actor.accountId}`), 403, "FORBIDDEN");
      await error(setup(actor).send(agenda + "?accountId=x&sort=asc"), 403, "FORBIDDEN");
    }
  });

  it("retains management-visible agenda memberships when the selected account changes roles", async () => {
    const seed = createV1Seed();
    const accountId = a["tecnico.demo"];
    seed.accounts.find(account => account.id === accountId)!.role = "supervisor";
    const store = createJobMockStore(seed);
    const { send } = setup(roles.management, { store });
    await read(await send(`${two}/assignments`, "PUT", { ...put, supervisorId: accountId }), 200);
    expect(await read(await send(`${agenda}?accountId=${accountId}`), 200)).toMatchObject({
      total: 2, items: [{ id: j["OBR-001"] }, { id: j["OBR-002"] }],
    });
    for (const [role, id] of [["supervisor", j["OBR-002"]], ["technician", j["OBR-001"]]] as const) {
      expect(await read(await setup({ role, accountId }, { store }).send(agenda), 200))
        .toMatchObject({ total: 1, items: [{ id }] });
    }
    await read(await send(`${one}/assignments`, "PUT", { ...put, supervisorId: a["supervisor.demo"] }), 200);
    expect(await read(await send(`${agenda}?accountId=${accountId}`), 200)).toMatchObject({
      total: 1, items: [{ id: j["OBR-002"] }],
    });
  });

  it.each([
    ["supervisorId", a["supervisor.demo"], matchingIds],
    ["technicianId", a["tecnico2.demo"], [j["OBR-002"]]],
  ] as const)("applies the management %s filter on its own", async (filter, id, ids) => {
    const body = await read(await setup().send(`${jobs}?${filter}=${id}`), 200);
    expect(body.total).toBe(ids.length);
    expect(body.items.map((job: { id: number }) => job.id)).toEqual(ids);
  });

  it.each([
    [jobs, "from=2026-12-05", [j["OBR-002"]]],
    [jobs, "to=2026-11-23", [j["OBR-001"], j["OBR-003"]]],
    [agenda, "from=2026-12-05", [j["OBR-002"]]],
    [agenda, "to=2026-11-23", [j["OBR-001"]]],
  ] as const)("filters %s with only %s", async (path, query, ids) => {
    const body = await read(await setup().send(`${path}?${query}`), 200);
    expect(body.total).toBe(ids.length);
    expect(body.items.map((job: { id: number }) => job.id)).toEqual(ids);
  });

  it("uses filter intersections, literal searches, date overlap and exact pagination echo", async () => {
    const { send } = setup();
    const query = new URLSearchParams({ q: "  AGRÍCOLA  ", clientId: String(c["CLI-01"]),
      supervisorId: String(a["supervisor.demo"]), technicianId: String(a["tecnico.demo"]),
      from: "2026-12-04", to: "2026-12-04", status: "en_proceso", limit: "01", offset: "0" });
    expect(await read(await send(`${jobs}?${query}`), 200)).toMatchObject({
      items: [{ id: j["OBR-001"] }], total: 1, limit: 1, offset: 0,
    });
    expect(await read(await send(jobs + "?from=0001-01-01&to=9999-12-31&limit=100&offset=2147483647"), 200))
      .toEqual({ items: [], total: 3, limit: 100, offset: 2147483647 });
    for (const q of ["a", "a".repeat(100), "😀".repeat(50), "x_y%", "OBR-001"]) {
      const expected = q === "a" ? 3 : Number(q === "OBR-001");
      expect(await read(await send(jobs + "?" + new URLSearchParams({ q })), 200)).toMatchObject({ total: expected });
    }
    expect(await read(await send(agenda + `?status=finalizada&accountId=${a["tecnico.demo"]}&to=2026-11-02`), 200))
      .toMatchObject({ total: 1, items: [{ id: j["OBR-003"] }] });
    expect(await read(await send(accounts + "?role=technician&q=PRUEBA&limit=1"), 200)).toEqual({
      total: 1, offset: 0, limit: 1, items: [{ id: a["tecnico.demo"], displayName: "Técnica de prueba", role: "technician" }],
    });
  });
});

describe("create receipts", () => {
  it("creates and replays a UUIDv7 receipt with the same body and Location", async () => {
    const uuid = "01890a5d-ac96-7bde-aa48-123456789abc";
    const { send } = setup();
    const original = await send(jobs, "POST", create, { "Idempotency-Key": uuid });
    const body = await read(original, 201);
    const location = original.headers.get("Location");
    expect(location).toBe(`${jobs}/${body.id}`);

    const replay = await send(jobs, "POST", create, { "Idempotency-Key": uuid.toUpperCase() });
    expect(replay.headers.get("Location")).toBe(location);
    expect(await read(replay, 201)).toEqual(body);
  });

  it("replays the original representation and Location across sessions, edits, deactivation and closure", async () => {
    const { send, store } = setup();
    const original = await send(jobs, "POST", create);
    const location = original.headers.get("Location")!;
    const body = await read(original, 201);
    expect(location).toBe(`${jobs}/${body.id}`);
    await read(await send(location, "PATCH", patch), 200);
    store.fixtures.closeJob(body.id, "2026-12-06T12:00:00.000Z");
    store.fixtures.deactivateAccount(a["tecnico.demo"]);
    const otherSession = setup(roles.management, { store, resolveActor: async () => ({ ...roles.management }) });
    const reordered = Object.fromEntries(Object.entries(create).reverse());
    const replay = await otherSession.send(jobs, "POST", reordered, { "Idempotency-Key": key.toUpperCase() });
    expect(replay.headers.get("Location")).toBe(location);
    expect(await read(replay, 201)).toEqual(body);
    expect(await read(await send(location), 200)).toMatchObject({ status: "finalizada", version: 2, location: patch.location });

    await error(setup({ ...roles.management, role: "finance" }, { store }).send(jobs, "POST", create), 403, "FORBIDDEN");
    await error(setup(null, { store }).send(jobs, "POST", create), 401, "SESSION_REQUIRED");
  });

  it("distinguishes changed scalars, omitted keys, array order and actor/key namespaces", async () => {
    const { store, send } = setup();
    await read(await send(jobs, "POST", create), 201);
    for (const changed of [
      { ...create, name: ` ${create.name}` }, { ...create, description: null },
      { ...create, technicianIds: create.technicianIds.slice().reverse() },
      { ...create, clientId: { a: null, z: [{ z: 1, a: "demo" }] } }, null, [create],
      JSON.stringify({ ...create, description: null }).replace('"description":null', '"description":1e999'),
      JSON.stringify({ ...create, description: null }).replace('"description":null', '"description":-1e999'),
      JSON.stringify({ ...create, description: null }).replace('"description":null', '"description":-0'),
    ]) {
      await error(send(jobs, "POST", changed), 409, "IDEMPOTENCY_KEY_REUSED");
    }
    await error(send(jobs, "POST", create, { "Idempotency-Key": secondKey }), 409, "JOB_CODE_TAKEN");
    const another = setup({ ...roles.management, accountId: a["gerencia2.demo"] }, { store });
    await error(another.send(jobs, "POST", create), 409, "JOB_CODE_TAKEN");
    await read(await another.send(jobs, "POST", { ...create, jobCode: "OBR-OTHER" }), 201);
  });

  it('distinguishes null from the string "null" in a create fingerprint', async () => {
    const { send } = setup();
    await read(await send(jobs, "POST", { ...create, description: null }), 201);
    await error(send(jobs, "POST", { ...create, description: "null" }), 409, "IDEMPOTENCY_KEY_REUSED");
  });

  it("leaves keys available after errors and only creates once for concurrent retries", async () => {
    const { send } = setup();
    await validation(send(jobs, "POST", { ...create, clientId: 999 }), "clientId", "OUT_OF_RANGE");
    const [a, b] = await Promise.all([send(jobs, "POST", create), send(jobs, "POST", create)]);
    expect(a.headers.get("Location")).toBe(b.headers.get("Location"));
    expect(await read(a, 201)).toEqual(await read(b, 201));
    expect(await read(await send(jobs + "?q=OBR-NEW"), 200)).toMatchObject({ total: 1 });
  });

  it("canonicalizes nested object keys and safely compares deeply nested invalid payloads", async () => {
    const { store, send } = setup();
    const make = vi.spyOn(store, "createJob");
    await validation(send(jobs, "POST", { ...create, description: { z: [{ b: 2, a: 1 }], a: 3 } }),
      "description", "INVALID_TYPE");
    await validation(send(jobs, "POST", { ...create, description: { a: 3, z: [{ a: 1, b: 2 }] } }),
      "description", "INVALID_TYPE");
    expect(make.mock.calls[0][2].fingerprint).toBe(make.mock.calls[1][2].fingerprint);
    await read(await send(jobs, "POST", create), 201);
    await error(send(jobs, "POST", "[".repeat(20000) + "0" + "]".repeat(20000)), 409, "IDEMPOTENCY_KEY_REUSED");
  });
});

function deferred() {
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  return { wait, finish };
}

describe("fault injection and abort", () => {
  it("intercepts first and forwards a delayed error and stalled proxy body without buffering", async () => {
    const delay = deferred();
    const cancel = vi.fn();
    const resolveActor = vi.fn();
    const { handler } = setup(null, { resolveActor, intercept: async request => {
      if (request.url.endsWith("/fault")) {
        await delay.wait;
        return Response.json({ code: "INTERNAL_ERROR" }, {
          status: 500, headers: { "Cache-Control": "max-age=60", "Set-Cookie": "demo=1" },
        });
      }
      return new Response(new ReadableStream({ cancel }), { status: 502, headers: { "Content-Type": "text/html" } });
    } });
    const fetcher = createJobsMockFetch(handler, origin);
    const delayed = fetcher("/fault").then(response => read(response, 500));
    delay.finish();
    expect(await delayed).toEqual({ code: "INTERNAL_ERROR" });
    const stalled = await fetcher(new URL(origin + one));
    expect(stalled.status).toBe(502);
    expect(stalled.headers.get("Cache-Control")).toBe("no-store");
    expect(stalled.headers.get("Content-Type")).toBe("application/json");
    expect(stalled.bodyUsed).toBe(false);
    await stalled.body!.cancel();
    expect(cancel).toHaveBeenCalledOnce();
    expect(resolveActor).not.toHaveBeenCalled();
  });

  it("aborts a stalled response read and cancels its source after headers arrive", async () => {
    const controller = new AbortController();
    const cancel = vi.fn(async () => { throw new Error("stream cancellation failed"); });
    const reading = deferred();
    const { handler } = setup(null, { intercept: () => new Response(new ReadableStream({
      pull: reading.finish, cancel,
    }, { highWaterMark: 0 }), { status: 502, statusText: "Bad Gateway" }) });
    const response = await createJobsMockFetch(handler, origin)(jobs, { signal: controller.signal });
    expect(response.statusText).toBe("Bad Gateway");
    const reader = response.body!.getReader();
    const result = expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
    await reading.wait;
    controller.abort("cancelled after headers");
    await result;
    expect(cancel).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "AbortError" }));
  }, 1000);

  it("forwards a response stream error and releases its source lock", async () => {
    const failure = new Error("broken response");
    const body = new ReadableStream({ pull() { throw failure; } });
    const response = await createJobsMockFetch(async () => new Response(body))(jobs);
    await expect(response.text()).rejects.toBe(failure);
    expect(body.locked).toBe(false);
  });

  it("forwards consumer cancellation while a response read is pending", async () => {
    const reading = deferred();
    const cancel = vi.fn();
    const body = new ReadableStream({ pull: reading.finish, cancel }, { highWaterMark: 0 });
    const response = await createJobsMockFetch(async () => new Response(body))(jobs);
    const reader = response.body!.getReader();
    const pending = reader.read();
    await reading.wait;
    await reader.cancel("consumer stopped");
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(cancel).toHaveBeenCalledExactlyOnceWith("consumer stopped");
    expect(body.locked).toBe(false);
  });

  it("cancels a late response body even if the handler ignores abort", async () => {
    const controller = new AbortController();
    const gate = deferred();
    const cancel = vi.fn(async () => { throw new Error("late stream cancellation failed"); });
    const fetcher = createJobsMockFetch(async () => {
      await gate.wait;
      return new Response(new ReadableStream({ cancel }));
    });
    const result = expect(fetcher(jobs, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await result;
    gate.finish();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  });

  it("preserves a response with no body", async () => {
    const { handler } = setup(null, { intercept: () => new Response(null, { status: 204 }) });
    const response = await createJobsMockFetch(handler)(jobs);
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it("does not turn intercept exceptions into leaked error data", async () => {
    const { send } = setup(null, { intercept: async () => { throw new Error("dato privado"); } });
    await error(send(jobs), 500, "INTERNAL_ERROR");
    await read(await setup(roles.management, { intercept: () => undefined }).send(jobs), 200);
  });

  it("rejects already-aborted signals before invoking the handler", async () => {
    const handler = vi.fn();
    await expect(createJobsMockFetch(handler)(jobs, { signal: AbortSignal.abort("cancel") })).rejects.toMatchObject({ name: "AbortError" });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(["intercept", "session"] as const)("aborts a Request waiting on %s without committing", async phase => {
    const gate = deferred();
    const entered = deferred();
    const pause = () => {
      entered.finish();
      return gate.wait;
    };
    const store = createJobMockStore();
    const createJob = vi.spyOn(store, "createJob");
    const { handler } = setup(roles.management, {
      store,
      ...(phase === "intercept" ? { intercept: () => pause().then(() => undefined) } :
        { resolveActor: () => pause().then(() => roles.management) }),
    });
    const controller = new AbortController();
    const request = new Request(origin + jobs, { method: "POST", headers: writeHeaders,
      body: JSON.stringify(create), signal: controller.signal });
    const underlying = vi.fn(handler);
    const pending = createJobsMockFetch(underlying)(request);
    const result = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await entered.wait;
    controller.abort();
    await result;
    gate.finish();
    await Promise.allSettled([underlying.mock.results[0].value]);
    expect(createJob).not.toHaveBeenCalled();
    const { send } = setup(roles.management, { store });
    expect(await read(await send(`${jobs}?q=${create.jobCode}`), 200)).toMatchObject({ total: 0, items: [] });
  });

  it("cancels a pending upload and tolerates a rejected stream cancellation", async () => {
    const { handler } = setup();
    const controller = new AbortController();
    const cancel = vi.fn(async () => { throw new Error("stream cancellation failed"); });
    const upload = new ReadableStream<Uint8Array>({ cancel });
    const init = { method: "POST", headers: writeHeaders, body: upload, duplex: "half" as const, signal: controller.signal };
    const pending = createJobsMockFetch(handler, origin)(jobs, init);
    const result = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    controller.abort();
    await result;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("propagates an aborted Request directly and falls back to localhost without a page location", async () => {
    const { handler } = setup();
    await expect(handler(new Request(origin + jobs, { signal: AbortSignal.abort() }))).rejects.toMatchObject({ name: "AbortError" });
    const intercept = vi.fn();
    const headers = new Headers(writeHeaders);
    headers.delete("Origin");
    vi.stubGlobal("location", undefined);
    try {
      const fetcher = createJobsMockFetch(setup(roles.management, { allowedOrigin: "http://localhost", intercept }).handler);
      await read(await fetcher(jobs, { method: "POST", headers, body: JSON.stringify(create) }), 201);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(intercept.mock.calls[0][0].url).toBe("http://localhost/api/jobs");
    expect(intercept.mock.calls[0][0].headers.has("Origin")).toBe(false);
  });

  it("uses the base URL origin and preserves a caller-supplied Origin", async () => {
    const { handler } = setup();
    const fetcher = createJobsMockFetch(handler, origin + "/preview/");
    const { Origin: explicitOrigin, ...headers } = writeHeaders;
    const input = new Request(origin + jobs, { method: "POST", headers, body: JSON.stringify(create) });
    await read(await fetcher(input), 201);
    await error(fetcher(jobs, {
      method: "POST", headers: { ...headers, origin: explicitOrigin + ":444" }, body: JSON.stringify(create),
    }), 403, "REQUEST_ORIGIN_REJECTED");
  });
});

const root = resolve(".");
const app = resolve(root, "app");
const testing = resolve(app, "features/jobs/testing");

function inside(directory: string, target: string) {
  const path = relative(directory, target);
  return path !== ".." && !path.startsWith("../") && !isAbsolute(path);
}

function localTarget(specifier: string, directory: string) {
  if (specifier.startsWith("~/")) return resolve(app, specifier.slice(2));
  if (specifier.startsWith("/")) return resolve(root, specifier.slice(1));
  if (specifier.startsWith(".")) return resolve(directory, specifier);
}

function literal(node: ts.Node | undefined) {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

// Vite expands variable parts into single-segment glob wildcards. Preserve static
// fragments, including fragments joined inside a template interpolation.
function dynamicPattern(node: ts.Expression): string {
  const text = literal(node);
  if (text !== undefined) return text;
  if (ts.isParenthesizedExpression(node)) return dynamicPattern(node.expression);
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map(span => dynamicPattern(span.expression) + span.literal.text).join("");
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return dynamicPattern(node.left) + dynamicPattern(node.right);
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "concat") {
    return dynamicPattern(node.expression.expression) + node.arguments.map(dynamicPattern).join("");
  }
  return "*";
}

function globLeaks(call: ts.CallExpression, file: string, testFiles: string[]) {
  const [input, options] = call.arguments;
  const expressions = input && ts.isArrayLiteralExpression(input) ? input.elements : [input];
  const patterns = expressions.map(literal);
  if (!patterns.every(pattern => pattern !== undefined)) return [call.getText()];
  if (options && (!ts.isObjectLiteralExpression(options) || options.properties.some(property =>
    !ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name),
  ))) return [call.getText()];
  const option = (name: string) => options && ts.isObjectLiteralExpression(options)
    ? [...options.properties].reverse().find((property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === name)?.initializer
    : undefined;
  const baseOption = option("base");
  const base = literal(baseOption);
  if (baseOption && base === undefined) return [call.getText()];
  const caseSensitive = option("caseSensitive");
  const matches = (candidate: string, pattern: string) => caseSensitive?.kind === ts.SyntaxKind.FalseKeyword
    ? matchesGlob(candidate.toLowerCase(), pattern.toLowerCase())
    : matchesGlob(candidate, pattern);
  const directory = dirname(file);
  const globBase = base ? resolve(base.startsWith("/") ? root : directory, base.replace(/^\//, "")) : directory;
  const absolute = (pattern: string) => pattern.startsWith("**") ? resolve(root, pattern) : localTarget(pattern, globBase);
  const exclusions = patterns.filter(pattern => pattern.startsWith("!")).map(pattern => absolute(pattern.slice(1)));
  return patterns.filter(pattern => {
    if (pattern.startsWith("!")) return false;
    const target = absolute(pattern);
    return !target || testFiles.some(candidate => matches(candidate, target) &&
      !exclusions.some(exclusion => exclusion && matches(candidate, exclusion)));
  });
}

function mockImports(source: string, file: string, testFiles: string[]) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const leaks: string[] = [];
  const visit = (node: ts.Node) => {
    let specifier: string | undefined;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = literal(node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      specifier = literal(node.moduleReference.expression);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) {
        const input = node.arguments[0];
        specifier = literal(input);
        if (input && specifier === undefined) {
          const pattern = dynamicPattern(input).replace(/\*+/g, "*").split(/[?#]/, 1)[0];
          const target = localTarget(pattern, dirname(file));
          // Fail closed when the importer leaves resolution up to runtime.
          if (!target || /@vite-ignore/.test(input.getFullText()) || (pattern.includes("*")
            ? testFiles.some(candidate => matchesGlob(candidate, target))
            : inside(testing, target))) {
            leaks.push(input.getText());
          }
        }
      } else if ((ts.isPropertyAccessExpression(callee) && callee.name.text === "glob" ||
        ts.isElementAccessExpression(callee) && literal(callee.argumentExpression) === "glob") &&
        ts.isMetaProperty(callee.expression) && callee.expression.keywordToken === ts.SyntaxKind.ImportKeyword) {
        leaks.push(...globLeaks(node, file, testFiles));
      }
    }
    if (specifier) {
      const target = localTarget(specifier.split(/[?#]/, 1)[0], dirname(file));
      if (target && inside(testing, target)) leaks.push(specifier);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return leaks;
}

describe("production import boundary", () => {
  const fixtureFile = resolve(app, "routes/fake.tsx");
  const fixtureFiles = [resolve(testing, "job-mock.ts")];
  it.each([
    ['import Mock from "~/features/jobs/testing/job-mock";', "~/features/jobs/testing/job-mock"],
    ['export { mock } from "../features/jobs/testing/job-mock";', "../features/jobs/testing/job-mock"],
    ['require ( /* comment */ "/app/features/jobs/testing/job-mock");', "/app/features/jobs/testing/job-mock"],
    ['import( /* preload */\n  "~/features/jobs/testing/job-mock");', "~/features/jobs/testing/job-mock"],
    ['import.meta.glob("/app/features/**/job-*.{ts,tsx}", { eager: true });', "/app/features/**/job-*.{ts,tsx}"],
    ['import.meta.glob(["./*.ts", "!./*.test.ts"], { "base": "../features/jobs/testing", eager: true });', "./*.ts"],
    ['import.meta.glob(`**/JOB-MOCK.TS`, { caseSensitive: false });', "**/JOB-MOCK.TS"],
    ['import.meta.glob(["./{jobs,other}/*/job-*.ts", "!./**/*.test.ts"], { base: "/app/features" });', "./{jobs,other}/*/job-*.ts"],
    ['import.meta.glob(patterns);', "import.meta.glob(patterns)"],
  ])("detects %s", (source, specifier) => {
    expect(mockImports(source, fixtureFile, fixtureFiles)).toEqual([specifier]);
  });

  it.each([
    ['`./${mode}/job-store.ts`', "job-store.ts"],
    ['`./${mode}/job-${moduleName}.ts?raw`', "job-mock.ts"],
    ['`./${"testing/" + moduleName}.ts`', "job-mock.ts"],
    ['`./${"testing/".concat(moduleName)}.ts`', "job-mock.ts"],
    ["modulePath", "job-mock.ts"],
  ])("detects dynamic imports through %s", (specifier, file) => {
    const importer = resolve(app, "features/jobs/fake.ts");
    expect(mockImports(`import(${specifier});`, importer, [resolve(testing, file)])).toEqual([specifier]);
  });

  it("ignores lookalike text, unmatched globs and excluded mock files", () => {
    const source = `
      // import("~/features/jobs/testing/job-mock");
      const text = 'require("~/features/jobs/testing/job-mock")';
      import "./testing-unrelated";
      import.meta.glob("/app/features/jobs/testing/*.css", { eager: true });
      import.meta.glob(["/app/**/*.ts", "!/app/features/jobs/testing/**"]);
    `;
    expect(mockImports(source, fixtureFile, fixtureFiles)).toEqual([]);
    expect(mockImports('import(`../features/jobs/production/${name}.ts`);', fixtureFile, fixtureFiles)).toEqual([]);
  });

  it("keeps production app imports out of jobs/testing", () => {
    const files = readdirSync(app, { recursive: true, encoding: "utf8", withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => resolve(entry.parentPath, entry.name));
    const testFiles = files.filter(file => inside(testing, file));
    const leaks: string[] = [];
    for (const file of files) {
      if (inside(testing, file) || !/\.[cm]?[jt]sx?$/.test(file) || /\.(test|spec)\.[^.]+$/.test(file)) continue;
      for (const specifier of mockImports(readFileSync(file, "utf8"), file, testFiles)) {
        leaks.push(`${relative(app, file)} → ${specifier}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});
