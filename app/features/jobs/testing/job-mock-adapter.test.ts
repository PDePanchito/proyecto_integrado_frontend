import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type {} from "vitest/jsdom";
import { createJobsApi, findJobByCode } from "../job-api";
import { jobError } from "../job-errors";
import type { JobReadRole } from "../job";
import { accountIds as a, clientIds as c, createV1Seed, jobIds as j } from "./job.fixtures";
import { createJobsMockFetch, createJobsMockHandler, type JobsMockOptions } from "./job-mock";
import { createJobMockStore, type MockActor } from "./job-store";

const management = { role: "management", accountId: a["gerencia.demo"] } satisfies MockActor;
const one = j["OBR-001"];
const two = j["OBR-002"];
const closed = j["OBR-003"];
const key = "a49ad44c-5129-473f-8027-0785b9298cf1";
const secondKey = key.replace(/^a/, "b");
const pageOrigin = "http://localhost:3000";
const signal = new AbortController().signal;
const input = {
  jobCode: "OBR-001", name: "Obra Demo", description: "Descripción Demo", location: "Chillán", clientId: c["CLI-01"],
  startDate: "2026-11-23", endDate: "2026-12-04", supervisorId: a["supervisor.demo"], technicianIds: [a["tecnico.demo"]],
};

function setup(
  initial: MockActor | null = management,
  seed = createV1Seed(),
  intercept?: JobsMockOptions["intercept"],
  baseUrl?: string,
) {
  const store = createJobMockStore(seed);
  let actor = initial;
  const origin = baseUrl === undefined ? window.location.origin : new URL(baseUrl).origin;
  const handler = createJobsMockHandler({ store, allowedOrigin: origin, resolveActor: () => actor, intercept });
  return {
    store, api: createJobsApi({ fetcher: baseUrl === undefined
      ? createJobsMockFetch(handler)
      : createJobsMockFetch(handler, baseUrl) }),
    setActor(next: MockActor | null) { actor = next; },
  };
}

describe("real adapter against the D3 mock", () => {
  const originalUrl = window.location.href;
  beforeAll(() => jsdom.reconfigure({ url: pageOrigin }));
  afterAll(() => jsdom.reconfigure({ url: originalUrl }));

  it.each([
    ["management", a["gerencia.demo"]], ["finance", a["finanzas.demo"]], ["reader", a["consulta.demo"]],
    ["supervisor", a["supervisor.demo"]], ["technician", a["tecnico.demo"]],
  ] as const satisfies readonly (readonly [JobReadRole, number])[])("decodes the %s register and detail", async (role, accountId) => {
    const { api } = setup({ role, accountId });
    const hasSummaryTeam = role === "management" || role === "supervisor";
    const scoped = role === "supervisor" || role === "technician";
    const page = await api.listJobs({ limit: 1, offset: 1 }, role, signal);
    expect(page).toMatchObject({ total: scoped ? 2 : 3, limit: 1, offset: 1 });
    expect(page.items[0].id).toBe(scoped ? closed : two);
    expect(Object.hasOwn(page.items[0], "supervisor")).toBe(hasSummaryTeam);
    const historical = await api.getJob(closed, role, signal);
    expect(historical).toMatchObject({ status: "finalizada", closedAt: null });
    expect(Object.hasOwn(historical, "supervisor")).toBe(role !== "finance" && role !== "reader");
    expect(Object.hasOwn(historical, "technicians")).toBe(role !== "finance" && role !== "reader");
    const filtered = await api.listJobs({ status: "en_proceso", limit: 100, offset: 2147483647 }, role, signal);
    expect(filtered).toEqual({ items: [], total: scoped ? 1 : 2, limit: 100, offset: 2147483647 });
  });

  it.each([
    ["management", a["gerencia.demo"]], ["supervisor", a["supervisor.demo"]], ["technician", a["tecnico.demo"]],
  ] as const)("decodes the %s agenda and supports a closed date window", async (role, accountId) => {
    const { api } = setup({ role, accountId });
    const page = await api.listAgenda({ status: "en_proceso", limit: 1 }, signal);
    expect(page).toMatchObject({ total: role === "management" ? 2 : 1, limit: 1, offset: 0 });
    expect(page.items[0]).toMatchObject({ id: one, status: "en_proceso" });
    expect(page.items[0]).not.toHaveProperty("supervisor");
    expect(page.items[0]).not.toHaveProperty("description");
    const historical = await api.listAgenda({
      status: "finalizada", from: "2026-11-06", ...(role === "management" ? { accountId: a["tecnico.demo"] } : {}),
    }, signal);
    expect(historical).toMatchObject({ total: 1, items: [{ id: closed }] });
  });

  it("decodes both assignable roles with pagination, excluding inactive accounts", async () => {
    const { api } = setup();
    expect(await api.listAssignableAccounts({ role: "supervisor", limit: 1, offset: 1 }, signal)).toEqual({
      total: 2, limit: 1, offset: 1, items: [{ id: a["supervisor.demo"], role: "supervisor", displayName: "Supervisora Demo Uno" }],
    });
    expect(await api.listAssignableAccounts({ role: "technician", q: "demo" }, signal)).toEqual({
      total: 1, limit: 20, offset: 0, items: [{ id: a["tecnico2.demo"], role: "technician", displayName: "Técnico Demo Dos" }],
    });
  });

  it.each([
    ["default base", undefined], ["explicit base", "https://preview.example.test/preview/"],
  ] as const)("creates, rereads, chains PATCH to PUT and replays with the %s", async (_variant, baseUrl) => {
    expect(window.location.origin).toBe(pageOrigin);
    const intercept = vi.fn<(request: Request) => undefined>(() => undefined);
    const { api } = setup(management, createV1Seed({ includeOBR001: false }), intercept, baseUrl);
    const created = await api.createJob(input, key, signal);
    expect(await api.getJob(created.id, "management", signal)).toEqual(created);
    expect(created).toMatchObject({ version: 1, status: "en_proceso", closedAt: null, jobCode: input.jobCode });
    const patched = await api.updateJob(created.id, { version: created.version, description: "  ", location: "Ñuble" }, signal, created);
    expect(patched).toMatchObject({ version: 2, description: null, location: "Ñuble" });
    const assigned = await api.replaceAssignments(created.id, {
      version: patched.version, supervisorId: a["supervisor2.demo"], technicianIds: [a["tecnico2.demo"]],
    }, signal, patched);
    expect(assigned).toMatchObject({
      version: 3, description: null, location: "Ñuble",
      supervisor: { id: a["supervisor2.demo"] }, technicians: [{ id: a["tecnico2.demo"] }],
    });
    expect(await api.getJob(created.id, "management", signal)).toEqual(assigned);
    const writes = intercept.mock.calls.map(([request]) => request).filter(request => request.method !== "GET");
    expect(writes.map(request => request.method)).toEqual(["POST", "PATCH", "PUT"]);
    for (const request of writes) {
      expect(request.headers.has("Origin")).toBe(false);
      expect(request.headers.get("X-Omega-Request")).toBe("1");
      expect(request.credentials).toBe("same-origin");
      expect(request.cache).toBe("no-store");
    }
    expect(await api.createJob(input, key.toUpperCase(), signal)).toEqual(created);
    await expect(api.createJob({ ...input, location: "Otro lugar demo" }, key, signal)).rejects.toMatchObject({
      status: 409, code: "IDEMPOTENCY_KEY_REUSED", feedback: { recovery: "review-before-create" },
    });
    await expect(api.createJob(input, secondKey, signal)).rejects.toMatchObject({
      status: 409, code: "JOB_CODE_TAKEN", feedback: {
        fields: { jobCode: "Este código de obra ya está registrado. Revisa la obra existente." }, recovery: "find-existing-job",
      },
    });
    expect(await findJobByCode(api, input.jobCode, "management", signal)).toMatchObject({ id: created.id, version: 3 });
  });

  it("refreshes a stale version, rejects a locked client, and detects closure ahead of version", async () => {
    const { api, store } = setup();
    const initial = await api.getJob(one, "management", signal);
    await expect(api.updateJob(one, { version: initial.version, clientId: c["CLI-02"] }, signal, initial))
      .rejects.toMatchObject({ status: 409, code: "JOB_CLIENT_LOCKED", feedback: {
        message: "No puedes cambiar el cliente porque la obra tiene registros asociados.",
      } });
    const changed = await api.updateJob(one, { version: initial.version, name: "Cambio Demo" }, signal, initial);
    await expect(api.updateJob(one, { version: initial.version, clientId: c["CLI-02"] }, signal, initial))
      .rejects.toMatchObject({ status: 409, code: "VERSION_CONFLICT" });
    const team = { version: initial.version, supervisorId: initial.supervisor.id, technicianIds: [] };
    await expect(api.replaceAssignments(one, team, signal, initial)).rejects.toMatchObject({
      status: 409, code: "VERSION_CONFLICT", feedback: {
        message: "Esta obra cambió mientras la editabas. Actualiza los datos y revisa los cambios.",
        recovery: "refresh-and-review",
      },
    });
    const fresh = await api.getJob(one, "management", signal);
    expect(fresh).toEqual(changed);
    expect(await api.replaceAssignments(one, { ...team, version: fresh.version }, signal, fresh))
      .toMatchObject({ version: 3, technicians: [] });
    const closedAt = "2026-12-06T10:00:00.000Z";
    store.fixtures.closeJob(one, closedAt);
    const closedError = { status: 409, code: "JOB_CLOSED", feedback: {
      message: "La obra está finalizada y no permite cambios.", recovery: "refresh-closed-job",
    } };
    await expect(api.updateJob(one, { version: 1, name: initial.name }, signal, initial)).rejects.toMatchObject(closedError);
    await expect(api.replaceAssignments(one, team, signal, initial)).rejects.toMatchObject(closedError);
    expect(await api.getJob(one, "management", signal)).toMatchObject({ status: "finalizada", closedAt, version: 3 });
  });

  it("maps real server client, assignee and agenda eligibility failures to Spanish fields", async () => {
    const seed = createV1Seed();
    seed.clients[2].deletedAt = "2026-12-06T10:00:00.000Z";
    const { api } = setup(management, seed);
    const invalid = (message: string, fields: Record<string, string>) => ({
      status: 400, code: "VALIDATION_FAILED", feedback: { message, fields, recovery: "correct-input" },
    });
    const form = "Revisa los campos indicados antes de guardar.";
    const account = "Selecciona una cuenta activa del perfil indicado.";
    await expect(api.createJob({ ...input, clientId: c["CLI-03"] }, key, signal)).rejects.toMatchObject(
      invalid(form, { clientId: "Selecciona un cliente disponible." }),
    );
    const current = await api.getJob(two, "management", signal);
    await expect(api.updateJob(two, { version: current.version, clientId: c["CLI-03"] }, signal, current)).rejects.toMatchObject(
      invalid(form, { clientId: "Selecciona un cliente disponible." }),
    );
    await expect(api.replaceAssignments(two, { version: current.version, supervisorId: a["gerencia.demo"],
      technicianIds: [a["tecnico.demo"], a["tecnico.inactivo.demo"]] }, signal, current)).rejects.toMatchObject(
      invalid(form, { supervisorId: account }),
    );
    await expect(api.replaceAssignments(two, { version: current.version, supervisorId: a["supervisor.demo"],
      technicianIds: [a["tecnico.demo"], a["tecnico.inactivo.demo"]] }, signal, current)).rejects.toMatchObject(
      invalid(form, { "technicianIds.1": account }),
    );
    await expect(api.listAgenda({ status: "en_proceso", accountId: a["tecnico.inactivo.demo"] }, signal))
      .rejects.toMatchObject(invalid("Revisa los filtros indicados.", { "query.accountId": account }));
    expect(await api.getJob(two, "management", signal)).toEqual(current);
  });

  it("maps 401, 403 and scoped 404 without clearing the session for permission or scope errors", async () => {
    const { api, setActor } = setup(null);
    const sessionRequired = vi.fn();
    window.addEventListener("omega:session-required", sessionRequired);
    try {
      await expect(api.getJob(one, "management", signal)).rejects.toMatchObject({
        status: 401, code: "SESSION_REQUIRED", feedback: { recovery: "sign-in" },
      });
      expect(sessionRequired).toHaveBeenCalledOnce();
      setActor({ role: "warehouse", accountId: a["bodega.demo"] });
      await expect(api.listJobs({}, "management", signal)).rejects.toMatchObject({
        status: 403, code: "FORBIDDEN", feedback: { message: "Tu perfil no tiene permiso para realizar esta acción." },
      });
      setActor({ role: "finance", accountId: a["finanzas.demo"] });
      await expect(api.createJob(input, key, signal)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
      await expect(api.listJobs({ supervisorId: a["supervisor.demo"] }, "finance", signal))
        .rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
      setActor({ role: "reader", accountId: a["consulta.demo"] });
      await expect(api.listAssignableAccounts({ role: "supervisor" }, signal)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
      await expect(api.listAgenda({ status: "en_proceso" }, signal)).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
      setActor({ role: "technician", accountId: a["tecnico.demo"] });
      await expect(api.getJob(two, "technician", signal)).rejects.toMatchObject({
        status: 404, code: "NOT_FOUND", feedback: { message: "La obra no está disponible.", recovery: "return-to-list" },
      });
      expect(sessionRequired).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener("omega:session-required", sessionRequired);
    }
  });

  it.each([500, 502])("keeps safe Spanish feedback for an injected HTTP %s", async status => {
    const { api } = setup(management, createV1Seed(), () => status === 500
      ? Response.json({ code: "INTERNAL_ERROR" }, { status })
      : new Response("<html>Proxy demo</html>", { status }));
    await expect(api.listJobs({}, "management", signal)).rejects.toSatisfy((error: unknown) =>
      jobError(error, "query").message === "No pudimos completar la solicitud. Inténtalo más tarde.");
  });
});
