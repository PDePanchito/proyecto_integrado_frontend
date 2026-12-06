import { describe, expect, it } from "vitest";
import type { AssignableAccountFilters, CreateJobInput, ReplaceJobAssignmentsInput } from "../job";
import { decodeAgendaItem, decodeAssignablePage, decodeJobDetail, decodeRegisterPage } from "../job-decoders";
import { accountIds as A, clientIds as C, createV1Seed, jobIds as J, OMEGA_D3_MOCK_ONLY_V1 } from "./job.fixtures";
import { createJobMockStore, type JobMockStore, type MockActor, type StoreResult } from "./job-store";

const first = J["OBR-001"];
const second = J["OBR-002"];
const closed = J["OBR-003"];
const client = C["CLI-01"];
const otherClient = C["CLI-02"];
const sup = A["supervisor.demo"];
const sup2 = A["supervisor2.demo"];
const tech = A["tecnico.demo"];
const tech2 = A["tecnico2.demo"];
const inactive = A["tecnico.inactivo.demo"];
const management = { accountId: A["gerencia.demo"], role: "management" } as const;
const alternate = { accountId: A["gerencia2.demo"], role: "management" } as const;
const finance = { accountId: A["finanzas.demo"], role: "finance" } as const;
const reader = { accountId: A["consulta.demo"], role: "reader" } as const;
const warehouse = { accountId: A["bodega.demo"], role: "warehouse" } as const;
const supervisor = { accountId: sup, role: "supervisor" } as const;
const supervisor2 = { accountId: sup2, role: "supervisor" } as const;
const technician = { accountId: tech, role: "technician" } as const;
const technician2 = { accountId: tech2, role: "technician" } as const;
const firstDate = "2026-11-23";
const endDate = "2026-12-04";
const initial = "2026-11-23T12:00:00.000Z";
const changedAt = "2026-12-05T13:00:00.000Z";
const key = "249ad44c-5129-473f-8027-0785b9298cf1";
const receipt = { key, fingerprint: "original" };
const anotherReceipt = { key: "349ad44c-5129-473f-8027-0785b9298cf1", fingerprint: "distinct" };
const open = { status: "en_proceso" } as const;
const finished = { status: "finalizada" } as const;
const creation: CreateJobInput = {
  jobCode: "OBR-001", name: "Instalación Demo", location: "Camino Demo, Chillán",
  clientId: client, startDate: firstDate, endDate, supervisorId: sup,
};
const replacement: ReplaceJobAssignmentsInput = { version: 1, supervisorId: sup, technicianIds: [tech] };

function value<T>(result: StoreResult<T>): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}
const ids = (result: StoreResult<{ items: { id: number }[] }>) => value(result).items.map(item => item.id);
const error = (code: string) => ({ ok: false, error: { code } });
const validation = (field: string, code = "OUT_OF_RANGE") =>
  ({ ok: false, error: { code: "VALIDATION_FAILED", details: [{ field, code }] } });
const fresh = () => createJobMockStore(createV1Seed({ includeOBR001: false }));

describe("V1 fixtures", () => {
  it("preserves the dataset accounts, RUTs, jobs, dates and generated ID mappings", () => {
    const seed = createV1Seed({ includeOBR001: true });
    expect(seed.accounts.map(({ username, displayName, role, isActive }) => [username, displayName, role, isActive])).toEqual([
      ["gerencia.demo", "Gerente Demo", "management", true],
      ["gerencia2.demo", "Gerenta Suplente Demo", "management", true],
      ["finanzas.demo", "Analista Finanzas Demo", "finance", true],
      ["bodega.demo", "Encargado Bodega Demo", "warehouse", true],
      ["supervisor.demo", "Supervisora Demo Uno", "supervisor", true],
      ["supervisor2.demo", "Supervisor Demo Dos", "supervisor", true],
      ["tecnico.demo", "Técnica de prueba", "technician", true],
      ["tecnico2.demo", "Técnico Demo Dos", "technician", true],
      ["consulta.demo", "Consulta Demo", "reader", true],
      ["consulta2.demo", "Consulta Demo Desactivable", "reader", true],
      ["tecnico.inactivo.demo", "Técnico Inactivo Demo", "technician", false],
    ]);
    expect(seed.accounts.every(account => A[account.username as keyof typeof A] === account.id)).toBe(true);
    expect(seed.clients).toEqual([
      { id: client, legalName: "Agrícola Los Aromos Demo SpA", rut: "77.777.777-7" },
      { id: otherClient, legalName: "Frutícola Valle Itata Demo Ltda.", rut: "88.888.888-8" },
      { id: C["CLI-03"], legalName: "Servicios Térmicos Demo SpA", rut: "99.999.999-9" },
    ]);
    expect(seed.jobs).toEqual([
      {
        id: first, jobCode: "OBR-001", name: "Mantención de cámara de frío N.° 1 (demo)", location: "Camino Demo km 3, Chillán",
        clientId: client, startDate: firstDate, endDate, status: "en_proceso", supervisorId: sup, technicianIds: [tech],
        hasOperationalReferences: true, description: null, closedAt: null, version: 1, createdAt: initial, updatedAt: initial,
      },
      {
        id: second, jobCode: "OBR-002", name: "Instalación de equipo de frío (demo)", location: "Parcela Demo 12, San Carlos",
        clientId: otherClient, startDate: "2026-11-24", endDate: "2026-12-11", status: "en_proceso",
        supervisorId: sup2, technicianIds: [tech2], hasOperationalReferences: false,
        description: null, closedAt: null, version: 1, createdAt: initial, updatedAt: initial,
      },
      {
        id: closed, jobCode: "OBR-003", name: "Revisión de túnel de frío (demo, finalizada)", location: "Camino Demo km 3, Chillán",
        clientId: client, startDate: "2026-11-02", endDate: "2026-11-06", status: "finalizada",
        supervisorId: sup, technicianIds: [tech], hasOperationalReferences: false,
        description: null, closedAt: null, version: 1, createdAt: initial, updatedAt: initial,
      },
    ]);
    const all = [...Object.values(A), ...Object.values(C), ...Object.values(J)];
    expect(new Set(all).size).toBe(all.length);
    expect(all.every(id => Number.isInteger(id) && id > all.length && id <= 2147483647)).toBe(true);
  });

  it("exposes the exact production bundle scanner marker", () => {
    expect(OMEGA_D3_MOCK_ONLY_V1).toBe("OMEGA_D3_MOCK_ONLY_V1");
    expect(createJobMockStore().marker).toBe("OMEGA_D3_MOCK_ONLY_V1");
  });

  it("returns fresh deep copies with optional OBR-001 exclusion and isolates stores from seeds and each other", () => {
    const full = createV1Seed();
    const seed = createV1Seed({ includeOBR001: false });
    expect(seed).toEqual({ ...full, jobs: full.jobs.slice(1) });
    const left = createJobMockStore(seed);
    const right = createJobMockStore(seed);
    seed.accounts[0].isActive = false;
    seed.clients[1].legalName = "Otro cliente";
    seed.jobs[0].technicianIds.length = 0;
    const original = value(right.getJob(management, second));
    expect(value(left.getJob(management, second))).toEqual(original);
    expect(original.client.name).toBe(full.clients[1].legalName);
    expect(original.technicians?.map(account => account.id)).toEqual([tech2]);
    const saved = value(left.createJob(management, creation, receipt));
    expect(value(right.createJob(management, creation, anotherReceipt))).toEqual(saved);
    value(left.updateJob(management, second, { version: 1, name: "Obra actualizada" }));
    expect(value(right.getJob(management, second))).toEqual(original);
    expect(createV1Seed()).toEqual(full);
  });
});

describe("sessions, permissions and projections", () => {
  function operations(store: JobMockStore, actor: MockActor | null | undefined, id: number | undefined) {
    return [
      store.listJobs(actor), store.getJob(actor, id), store.createJob(actor, creation, receipt),
      store.updateJob(actor, id, { version: 1, name: "Obra" }), store.replaceAssignments(actor, id, replacement),
      store.listAssignableAccounts(actor, { role: "technician" }), store.listAgenda(actor, open),
    ];
  }

  it.each([undefined, null, { accountId: 12, role: "management" }, { accountId: inactive, role: "technician" }] as const)(
    "requires an active session on all seven operations (%j)", actor => {
      expect(operations(createJobMockStore(), actor, undefined)).toEqual(Array(7).fill(error("SESSION_REQUIRED")));
    },
  );

  it("denies all warehouse operations before examining IDs or data", () => {
    expect(operations(createJobMockStore(), warehouse, undefined)).toEqual(Array(7).fill(error("FORBIDDEN")));
  });

  it.each([finance, reader, supervisor, technician])("enforces read-only permissions for $role", actor => {
    const store = createJobMockStore();
    const [list, detail, create, patch, put, accounts] = operations(store, actor, first);
    expect(list.ok && detail.ok).toBe(true);
    expect([create, patch, put, accounts]).toEqual(Array(4).fill(error("FORBIDDEN")));
    const agenda = store.listAgenda(actor, open);
    if (actor.role === "supervisor" || actor.role === "technician") {
      expect(ids(agenda)).toEqual([first]);
    } else {
      expect(agenda).toEqual(error("FORBIDDEN"));
    }
    const missing = operations(store, actor, undefined);
    expect(missing[1]).toEqual(error("NOT_FOUND"));
    expect(missing.slice(2, 6)).toEqual(Array(4).fill(error("FORBIDDEN")));
    for (const filter of [{ supervisorId: sup }, { technicianId: tech }]) {
      expect(store.listJobs(actor, filter)).toEqual(error("FORBIDDEN"));
    }
  });

  it.each([undefined, 99, 0, -1, 2147483648])("does not disclose missing or invalid job ID %s", id => {
    const store = createJobMockStore();
    expect(store.getJob(management, id)).toEqual(error("NOT_FOUND"));
    expect(store.getJob(technician, id)).toEqual(error("NOT_FOUND"));
    expect(store.updateJob(management, id, { version: 1, name: "Obra" })).toEqual(error("NOT_FOUND"));
    expect(store.replaceAssignments(management, id, replacement)).toEqual(error("NOT_FOUND"));
  });

  it("applies current assignment scope before totals, pagination and projection", () => {
    const store = createJobMockStore();
    expect(ids(store.listJobs(supervisor2))).toEqual([second]);
    expect(ids(store.listJobs(technician2))).toEqual([second]);
    expect(store.getJob(supervisor2, first)).toEqual(error("NOT_FOUND"));
    expect(store.getJob(technician, second)).toEqual(error("NOT_FOUND"));
    expect(value(store.listJobs(technician, { limit: 1, offset: 1 }))).toMatchObject({ items: [{ id: closed }], total: 2 });
    expect(value(store.listJobs(supervisor2, { limit: 1, offset: 1 }))).toEqual({ items: [], total: 1, limit: 1, offset: 1 });
    expect(ids(store.listJobs(supervisor2, { clientId: client }))).toEqual([]);
  });

  it("uses the session role while reading each assignee's current stored role and activity separately", () => {
    const seed = createV1Seed();
    seed.accounts.find(account => account.id === sup)!.role = "reader";
    const store = createJobMockStore(seed);
    expect(ids(store.listJobs(supervisor))).toEqual([first, closed]);
    expect(value(store.getJob(supervisor, first)).supervisor).toEqual({
      id: sup, displayName: "Supervisora Demo Uno", role: "supervisor", isActive: true,
    });
    expect(store.listAgenda(management, { ...open, accountId: sup })).toEqual(validation("query.accountId"));
    expect(store.replaceAssignments(management, first, replacement)).toEqual(validation("supervisorId"));
  });

  it.each([management, finance, reader, supervisor, technician])("produces exact wire fields for $role", actor => {
    const store = createJobMockStore();
    const base = {
      id: first, jobCode: "OBR-001", name: "Mantención de cámara de frío N.° 1 (demo)",
      location: "Camino Demo km 3, Chillán", client: { id: client, name: "Agrícola Los Aromos Demo SpA" },
      startDate: firstDate, endDate, status: "en_proceso", version: 1, budget: null,
    };
    const lead = { id: sup, displayName: "Supervisora Demo Uno" };
    const page = value(store.listJobs(actor));
    expect(page.items[0]).toEqual(actor === management || actor === supervisor ? { ...base, supervisor: lead } : base);
    expect(page.total).toBe(actor === supervisor || actor === technician ? 2 : 3);
    expect(decodeRegisterPage(page, { limit: 20, offset: 0 }, {}, actor.role).total).toBe(page.total);
    const detail = value(store.getJob(actor, first));
    const basic = { ...base, description: null, closedAt: null, createdAt: initial, updatedAt: initial };
    expect(detail).toEqual(actor === finance || actor === reader ? basic : {
      ...basic, supervisor: { ...lead, role: "supervisor", isActive: true },
      technicians: [{ id: tech, displayName: "Técnica de prueba", role: "technician", isActive: true }],
    });
    expect(decodeJobDetail(detail, actor.role, first)).toMatchObject({ id: first });
    expect(value(store.getJob(actor, closed))).toMatchObject({ status: "finalizada", closedAt: null });
  });

  it.each([finance, reader, management, supervisor, technician])("returns the recorded closure date for $role", actor => {
    const store = createJobMockStore();
    store.fixtures.closeJob(first, changedAt);

    const detail = value(store.getJob(actor, first));
    expect(decodeJobDetail(detail, actor.role, first, "finalizada").closedAt).toBe(changedAt);
  });
});

describe("job register", () => {
  it.each([
    [{}, [first, second, closed]],
    [open, [first, second]],
    [finished, [closed]],
    [{ clientId: otherClient }, [second]],
    [{ clientId: C["CLI-03"] }, []],
    [{ from: endDate }, [first, second]],
    [{ from: "2026-12-05" }, [second]],
    [{ to: firstDate }, [first, closed]],
    [{ to: "2026-11-22" }, [closed]],
    [{ from: firstDate, to: firstDate }, [first]],
    [{ from: endDate, to: endDate }, [first, second]],
    [{ from: "2026-11-07", to: "2026-11-22" }, []],
    [{ q: "  oBr-002  " }, [second]],
    [{ q: "TÚNEL" }, [closed]],
    [{ q: "AGRÍCOLA LOS AROMOS" }, [first, closed]],
    [{ q: "Chillán" }, []],
    [{ q: "77.777.777-7" }, []],
    [{ q: "%" }, []],
    [{ q: "_" }, []],
    [{ supervisorId: sup }, [first, closed]],
    [{ technicianId: tech2 }, [second]],
    [{ supervisorId: tech }, []],
    [{ technicianId: 123 }, []],
    [{ ...open, q: "demo", supervisorId: sup, technicianId: tech, clientId: client, from: endDate, to: endDate }, [first]],
    [{ ...open, q: "demo", supervisorId: sup, technicianId: tech2, clientId: client, from: endDate, to: endDate }, []],
  ] as const)("combines literal and inclusive filters %j", (filters, expected) => {
    expect(ids(createJobMockStore().listJobs(management, filters))).toEqual(expected);
  });

  it.each(["OBR-002", "equipo de frío", "Valle Itata"])("applies register search %s before pagination and totals", q => {
    const page = value(createJobMockStore().listJobs(management, { ...open, q, limit: 1 }));
    expect(page).toMatchObject({ items: [{ id: second }], total: 1, limit: 1, offset: 0 });
  });

  it("matches literal wildcard characters in stored values without treating them as patterns", () => {
    const seed = createV1Seed();
    seed.jobs[0].name = "Avance 25%";
    seed.jobs[1].jobCode = "OBR_002";
    const store = createJobMockStore(seed);
    expect(ids(store.listJobs(management, { q: "%" }))).toEqual([first]);
    expect(ids(store.listJobs(management, { q: "_" }))).toEqual([second]);
  });

  it("breaks ties by ID and counts filtered rows before all pagination boundaries", () => {
    const seed = createV1Seed();
    seed.jobs[1].startDate = firstDate;
    const store = createJobMockStore(seed);
    expect(value(store.listJobs(management, { limit: 1 }))).toMatchObject({ total: 3, items: [{ id: second }], limit: 1, offset: 0 });
    expect(ids(store.listJobs(management, { limit: 100 }))).toEqual([second, first, closed]);
    expect(value(store.listJobs(management, { ...open, limit: 100, offset: 2147483647 }))).toEqual({
      items: [], total: 2, limit: 100, offset: 2147483647,
    });
  });

  it("paginates 101 filtered matches in register order at the maximum limit", () => {
    const seed = createV1Seed();
    const extraIds = Array.from({ length: 99 }, (_, index) => 2000 + index);
    seed.jobs.push(...[...extraIds].reverse().map(id => ({
      ...seed.jobs[0], id, jobCode: `OBR-PAGE-${id}`,
    })));
    const store = createJobMockStore(seed);

    const page = value(store.listJobs(management, { ...open, limit: 100 }));
    expect(page).toMatchObject({ total: 101, limit: 100, offset: 0 });
    expect(page.items.map(item => item.id)).toEqual([first, ...extraIds]);
    const lastPage = value(store.listJobs(management, { ...open, limit: 100, offset: 100 }));
    expect(lastPage).toMatchObject({ total: 101, limit: 100, offset: 100 });
    expect(lastPage.items.map(item => item.id)).toEqual([second]);
  });

  it("filters by technician membership without matching the same account as supervisor", () => {
    const seed = createV1Seed();
    seed.accounts.find(account => account.id === sup)!.role = "technician";
    const store = createJobMockStore(seed);
    value(store.replaceAssignments(management, second, { version: 1, supervisorId: sup2, technicianIds: [sup] }));

    const filters = { ...open, technicianId: sup };
    const page = value(store.listJobs(management, filters));
    const decoded = decodeRegisterPage(page, { limit: 20, offset: 0 }, filters, management.role);
    expect(decoded.total).toBe(1);
    expect(decoded.items.map(item => item.id)).toEqual([second]);
  });
});

describe("atomic creation", () => {
  it("creates a complete wire detail with deterministic time and a nonfixture ID, then reads it back", () => {
    const seed = createV1Seed({ includeOBR001: false });
    const store = createJobMockStore(seed, { now: () => new Date(changedAt) });
    const { body, replayed } = value(store.createJob(management, {
      ...creation, name: ` ${creation.name} `, location: ` ${creation.location} `,
    }, receipt));
    expect(replayed).toBe(false);
    expect(Object.values(J)).not.toContain(body.id);
    expect(body).toEqual({
      id: body.id, jobCode: creation.jobCode, name: creation.name, location: creation.location,
      startDate: firstDate, endDate, client: { id: client, name: seed.clients[0].legalName },
      status: "en_proceso", closedAt: null, description: null, budget: null, version: 1,
      createdAt: changedAt, updatedAt: changedAt,
      supervisor: { id: sup, displayName: "Supervisora Demo Uno", role: "supervisor", isActive: true }, technicians: [],
    });
    expect(value(store.getJob(supervisor, body.id))).toEqual(body);
    expect(store.getJob(technician, body.id)).toEqual(error("NOT_FOUND"));
    expect(decodeJobDetail(body, "management", body.id)).toMatchObject({ version: 1 });
  });

  it("reloads the selected client and supervisor and allows a client change on the new job", () => {
    const store = fresh();
    const { body } = value(store.createJob(management, {
      ...creation, clientId: otherClient, supervisorId: sup2,
    }, receipt));
    const before = value(store.getJob(management, body.id));
    expect(before).toMatchObject({
      client: { id: otherClient, name: "Frutícola Valle Itata Demo Ltda." },
      supervisor: { id: sup2, displayName: "Supervisor Demo Dos", role: "supervisor", isActive: true },
      version: 1,
    });
    const saved = value(store.updateJob(management, body.id, { version: before.version, clientId: C["CLI-03"] }));
    expect(saved).toMatchObject({
      client: { id: C["CLI-03"], name: "Servicios Térmicos Demo SpA" },
      supervisor: { id: sup2 },
      version: 2,
    });
    expect(value(store.getJob(management, body.id))).toEqual(saved);
  });

  it("rejects exact duplicate codes across statuses but accepts distinct codes with a shared prefix", () => {
    const store = createJobMockStore();
    expect(store.createJob(management, { ...creation, jobCode: " OBR-001 " }, receipt)).toEqual(error("JOB_CODE_TAKEN"));
    expect(store.createJob(management, { ...creation, jobCode: "OBR-003" }, receipt)).toEqual(error("JOB_CODE_TAKEN"));
    const next = value(store.createJob(management, { ...creation, jobCode: "OBR-001-A" }, receipt)).body;
    expect(next.jobCode).toBe("OBR-001-A");
  });

  it("preserves a seeded job that occupies the next generated ID", () => {
    const candidate = value(fresh().createJob(management, creation, receipt)).body.id;
    const seed = createV1Seed({ includeOBR001: false });
    seed.jobs.push({ ...seed.jobs[0], id: candidate, jobCode: "OBR-004" });
    const store = createJobMockStore(seed);
    const seeded = value(store.getJob(management, candidate));
    const created = value(store.createJob(management, creation, receipt)).body;

    expect(created.id).not.toBe(candidate);
    expect(value(store.getJob(management, candidate))).toEqual(seeded);
    expect(value(store.getJob(management, created.id))).toEqual(created);
  });

  it.each([
    [{ clientId: 74 }, "clientId"],
    [{ clientId: 0 }, "clientId"],
    [{ supervisorId: 74 }, "supervisorId"],
    [{ supervisorId: inactive }, "supervisorId"],
    [{ supervisorId: tech }, "supervisorId"],
    [{ technicianIds: [74] }, "technicianIds.0"],
    [{ technicianIds: [inactive] }, "technicianIds.0"],
    [{ technicianIds: [sup2] }, "technicianIds.0"],
    [{ technicianIds: [tech, sup] }, "technicianIds.1"],
    [{ technicianIds: [inactive, sup] }, "technicianIds.1"],
    [{ technicianIds: [tech, tech2, tech] }, "technicianIds.2", "DUPLICATE"],
    [{ endDate: "2026-11-22" }, "endDate"],
  ] as const)("rejects %j without persisting a job, team, or receipt", (...[patch, field, code]) => {
    const store = fresh();
    const before = value(store.listJobs(management));
    expect(store.createJob(management, { ...creation, ...patch }, receipt)).toEqual(validation(field, code));
    expect(value(store.listJobs(management))).toEqual(before);
    const good = value(store.createJob(management, { ...creation, technicianIds: [tech] }, { ...receipt, fingerprint: "corrected" }));
    expect(good.replayed).toBe(false);
    expect(ids(store.listJobs(technician))).toEqual([good.body.id, closed]);
    expect(good.body.technicians.map(account => account.id)).toEqual([tech]);
  });

  it("rejects a soft-deleted client on create or a changed PATCH client ID", () => {
    const seed = createV1Seed({ includeOBR001: false });
    seed.clients[0].deletedAt = changedAt;
    const store = createJobMockStore(seed);
    expect(store.createJob(management, creation, receipt)).toEqual(validation("clientId"));
    expect(store.updateJob(management, second, { version: 1, clientId: client })).toEqual(validation("clientId"));
    expect(ids(store.listJobs(management))).toEqual([second, closed]);
  });

  it("does not assign an inactive supervisor and aggregates independent team failures", () => {
    const store = fresh();
    store.fixtures.deactivateAccount(sup);
    expect(store.createJob(management, { ...creation, technicianIds: [inactive] }, receipt)).toEqual({
      ok: false, error: { code: "VALIDATION_FAILED", details: [
        { field: "supervisorId", code: "OUT_OF_RANGE" }, { field: "technicianIds.0", code: "OUT_OF_RANGE" },
      ] },
    });
  });

  it("applies the 0/1/100/101 technician boundaries atomically to create and PUT", () => {
    const seed = createV1Seed({ includeOBR001: false });
    const technicians = Array.from({ length: 101 }, (_, index) => 2147483647 - index);
    seed.accounts.push(...technicians.map(id => ({
      id, username: `tecnico-${id}.demo`, displayName: `Técnico Demo ${id}`, role: "technician" as const, isActive: true,
    })));
    const store = createJobMockStore(seed);
    expect(store.createJob(management, { ...creation, technicianIds: technicians }, receipt)).toEqual(validation("technicianIds"));
    const accepted = technicians.slice(0, 100);
    const created = value(store.createJob(management, {
      ...creation, startDate: endDate, technicianIds: accepted, description: " Registro de prueba ",
    }, receipt)).body;
    expect(created.technicians.map(account => account.id)).toEqual([...accepted].reverse());
    expect(created.description).toBe("Registro de prueba");
    accepted.length = 0;
    expect(value(store.getJob(management, created.id))).toEqual(created);
    expect(store.replaceAssignments(management, created.id, { ...replacement, technicianIds: technicians })).toEqual(validation("technicianIds"));
    expect(value(store.getJob(management, created.id))).toEqual(created);
    const empty = value(store.replaceAssignments(management, created.id, { ...replacement, technicianIds: [] }));
    expect(empty).toMatchObject({ technicians: [], version: 2 });
    const single = value(store.replaceAssignments(management, created.id, { ...replacement, version: 2 }));
    expect(single.technicians.map(account => account.id)).toEqual([tech]);
    const restored = value(store.replaceAssignments(management, created.id, {
      ...replacement, version: 3, technicianIds: technicians.slice(0, 100),
    }));
    expect(restored.technicians).toEqual(created.technicians);
    expect(restored.version).toBe(4);
  });
});

describe("create receipts", () => {
  it("keeps the original result across replay, replacement, edits, eligibility changes and closure", () => {
    const store = fresh();
    const input = { ...creation, technicianIds: [tech] };
    const saved = value(store.createJob(management, input, receipt));
    const { id } = saved.body;
    value(store.updateJob(management, id, { version: 1, name: "Otro nombre" }));
    value(store.replaceAssignments(management, id, { version: 2, supervisorId: sup2, technicianIds: [] }));
    const beforeClosure = value(store.getJob(management, id));
    store.fixtures.deactivateAccount(sup);
    store.fixtures.closeJob(id, changedAt);
    expect(value(store.getJob(management, id))).toEqual({ ...beforeClosure, status: "finalizada", closedAt: changedAt });
    expect(store.updateJob(management, id, { version: 1, name: "Obra" })).toEqual(error("JOB_CLOSED"));
    expect(value(store.createJob({ ...management }, input, { ...receipt, key: key.toUpperCase() }))).toEqual({
      body: saved.body, replayed: true,
    });
    expect(store.createJob(management, input, { ...receipt, fingerprint: "different" })).toEqual(error("IDEMPOTENCY_KEY_REUSED"));
    expect(store.createJob({ ...management, role: "reader" }, input, receipt)).toEqual(error("FORBIDDEN"));
    store.fixtures.deactivateAccount(management.accountId);
    expect(store.createJob(management, input, receipt)).toEqual(error("SESSION_REQUIRED"));
  });

  it("isolates keys and actors, but not the job-code unique constraint", () => {
    const store = fresh();
    const original = value(store.createJob(management, creation, receipt));
    expect(store.createJob(management, creation, anotherReceipt)).toEqual(error("JOB_CODE_TAKEN"));
    expect(store.createJob(alternate, creation, receipt)).toEqual(error("JOB_CODE_TAKEN"));
    const otherActor = value(store.createJob(alternate, { ...creation, jobCode: "OBR-004" }, receipt));
    const otherKey = value(store.createJob(management, { ...creation, jobCode: "OBR-005" }, anotherReceipt));
    expect(otherActor.replayed || otherKey.replayed).toBe(false);
    expect(new Set([original.body.id, otherActor.body.id, otherKey.body.id]).size).toBe(3);
    expect(value(store.createJob(management, creation, receipt))).toEqual({ body: original.body, replayed: true });
  });
});

describe("metadata PATCH and assignment PUT", () => {
  it.each([
    ["forward", "2026-12-14", "2026-12-18"],
    ["backward", "2026-11-12", "2026-11-20"],
  ])("reschedules both dates %s in one PATCH and persists one version bump", (_direction, startDate, endDate) => {
    const store = createJobMockStore();
    const expected = { startDate, endDate, version: 2 };

    expect(value(store.updateJob(management, second, { version: 1, startDate, endDate }))).toMatchObject(expected);
    expect(value(store.getJob(management, second))).toMatchObject(expected);
  });

  it.each([
    ["reversed dates within the original interval", { startDate: "2026-12-04", endDate: "2026-12-01" }],
    ["start after the stored end", { startDate: "2026-12-14" }],
    ["end before the stored start", { endDate: "2026-11-20" }],
  ] as const)("rejects a PATCH with %s without changing stored data", (_scenario, patch) => {
    const store = createJobMockStore();
    const before = value(store.getJob(management, second));

    expect(store.updateJob(management, second, { version: before.version, ...patch })).toEqual(validation("endDate"));
    expect(value(store.getJob(management, second))).toEqual(before);
  });

  it("validates merged dates and accepts equal endpoints and a new active client with one version bump", () => {
    const store = createJobMockStore(undefined, { now: () => new Date(changedAt) });
    const before = value(store.getJob(management, second));
    expect(store.updateJob(management, second, { version: 1, startDate: "2026-12-12" })).toEqual(validation("endDate"));
    expect(store.updateJob(management, second, { version: 1, endDate: firstDate })).toEqual(validation("endDate"));
    expect(store.updateJob(management, second, { version: 1, clientId: 78 })).toEqual(validation("clientId"));
    expect(value(store.getJob(management, second))).toEqual(before);
    const saved = value(store.updateJob(management, second, {
      version: 1, clientId: client, startDate: before.endDate, location: " Nueva ubicación ",
    }));
    expect(saved).toEqual({
      ...before, client: { id: client, name: "Agrícola Los Aromos Demo SpA" }, startDate: before.endDate,
      location: "Nueva ubicación", version: 2, updatedAt: changedAt,
    });
    expect(value(store.getJob(management, second))).toEqual(saved);
  });

  it.each([
    ["clientId", { clientId: client }, { client: { id: client, name: "Agrícola Los Aromos Demo SpA" } }],
    ["location", { location: " Nueva ubicación " }, { location: "Nueva ubicación" }],
    ["startDate", { startDate: firstDate }, { startDate: firstDate }],
    ["endDate", { endDate }, { endDate }],
    ["name", { name: " Obra demo actualizada " }, { name: "Obra demo actualizada" }],
    ["description", { description: " Registro de prueba " }, { description: "Registro de prueba" }],
  ] as const)("persists %s as the sole PATCH change with one version bump", (_field, patch, expected) => {
    const store = createJobMockStore(undefined, { now: () => new Date(changedAt) });
    const before = value(store.getJob(management, second));
    const saved = value(store.updateJob(management, second, { version: before.version, ...patch }));
    expect(saved).toEqual({ ...before, ...expected, version: before.version + 1, updatedAt: changedAt });
    expect(value(store.getJob(management, second))).toEqual(saved);
  });

  it.each([null, "", "  "])("normalizes description %j to null and leaves omitted description alone", clear => {
    const store = createJobMockStore();
    const described = value(store.updateJob(management, first, { version: 1, description: " Registro de prueba " }));
    expect(described.description).toBe("Registro de prueba");
    const edited = value(store.updateJob(management, first, { version: 2, name: " Otra obra " }));
    expect(edited).toMatchObject({ description: described.description, name: "Otra obra", version: 3 });
    expect(value(store.updateJob(management, first, { version: 3, name: "   Otra obra " }))).toEqual(edited);
    const cleared = value(store.updateJob(management, first, { version: 3, description: clear }));
    expect(cleared.description).toBeNull();
    expect(cleared.version).toBe(4);
    expect(value(store.updateJob(management, first, { version: 4, description: clear }))).toEqual(cleared);
    expect(store.updateJob(management, first, { version: 3, description: clear })).toEqual(error("VERSION_CONFLICT"));
  });

  it("prioritizes closure, then version, then the client lock, while accepting a current no-op", () => {
    const seed = createV1Seed();
    seed.jobs[0].version = 2;
    const store = createJobMockStore(seed);
    const prior = value(store.getJob(management, first));
    const former = value(store.getJob(management, closed));
    expect(store.updateJob(management, first, { version: 1, clientId: otherClient })).toEqual(error("VERSION_CONFLICT"));
    expect(store.updateJob(management, first, { version: 2, clientId: otherClient })).toEqual(error("JOB_CLIENT_LOCKED"));
    expect(store.updateJob(management, first, { version: 1, clientId: client })).toEqual(error("VERSION_CONFLICT"));
    expect(value(store.updateJob(management, first, { version: 2, clientId: client }))).toEqual(prior);
    expect(store.updateJob(management, closed, { version: 2, name: former.name })).toEqual(error("JOB_CLOSED"));
    expect(store.replaceAssignments(management, closed, { ...replacement, version: 2 })).toEqual(error("JOB_CLOSED"));
  });

  it.each(["effective edit", "no-op"])("rejects a current-version PATCH %s after closure", change => {
    const store = createJobMockStore();
    const { version, name } = value(store.getJob(management, first));
    store.fixtures.closeJob(first, changedAt);
    expect(value(store.getJob(management, first))).toMatchObject({ version, status: "finalizada", closedAt: changedAt });
    expect(store.updateJob(management, first, {
      version, name: change === "no-op" ? name : "Obra demo actualizada",
    })).toEqual(error("JOB_CLOSED"));
  });

  it.each(["effective edit", "no-op"])("rejects a current-version PUT %s after closure", change => {
    const store = createJobMockStore();
    const { version } = value(store.getJob(management, first));
    store.fixtures.closeJob(first, changedAt);
    expect(value(store.getJob(management, first))).toMatchObject({ version, status: "finalizada", closedAt: changedAt });
    expect(store.replaceAssignments(management, first, {
      ...replacement, version, supervisorId: change === "no-op" ? sup : sup2,
    })).toEqual(error("JOB_CLOSED"));
  });

  it("rejects a stale PATCH before checking whether the new client exists", () => {
    const store = createJobMockStore();
    const saved = value(store.updateJob(management, second, { version: 1, name: "Obra demo actualizada" }));
    expect(saved.version).toBe(2);
    expect(store.updateJob(management, second, { version: 1, clientId: 78 })).toEqual(error("VERSION_CONFLICT"));
  });

  it("rejects a stale PUT before checking whether the requested technician is active", () => {
    const store = createJobMockStore();
    const saved = value(store.updateJob(management, second, { version: 1, name: "Obra demo actualizada" }));
    expect(saved.version).toBe(2);
    expect(store.replaceAssignments(management, second, {
      version: 1, supervisorId: sup2, technicianIds: [inactive],
    })).toEqual(error("VERSION_CONFLICT"));
  });

  it.each(["PATCH", "PUT"] as const)("rejects %s with a version ahead of the stored version", method => {
    const store = createJobMockStore();
    const before = value(store.getJob(management, first));
    const history = store.fixtures.assignmentHistory(first);
    const version = before.version + 1;
    const result = method === "PATCH"
      ? store.updateJob(management, first, { version, name: "Obra demo actualizada" })
      : store.replaceAssignments(management, first, { version, supervisorId: sup2, technicianIds: [tech2] });

    expect(result).toEqual(error("VERSION_CONFLICT"));
    expect(value(store.getJob(management, first))).toEqual(before);
    expect(store.fixtures.assignmentHistory(first)).toEqual(history);
  });

  it("shares one version across forms in both directions and preserves normalized no-ops", () => {
    const store = createJobMockStore();
    const original = value(store.getJob(management, first));
    expect(value(store.replaceAssignments(management, first, replacement))).toEqual(original);
    const patched = value(store.updateJob(management, first, { version: 1, name: "Obra demo actualizada" }));
    expect(patched.version).toBe(2);
    expect(patched.updatedAt).not.toBe(original.updatedAt);
    expect(store.replaceAssignments(management, first, replacement)).toEqual(error("VERSION_CONFLICT"));
    const assigned = value(store.replaceAssignments(management, first, {
      ...replacement, version: 2, technicianIds: [tech, tech2],
    }));
    expect(assigned.version).toBe(3);
    expect(assigned.updatedAt).not.toBe(patched.updatedAt);
    expect(assigned.createdAt).toBe(patched.createdAt);
    expect(assigned.technicians.map(account => account.id)).toEqual([tech2, tech]);
    expect(value(store.replaceAssignments(management, first, {
      ...replacement, version: 3, technicianIds: [tech2, tech],
    }))).toEqual(assigned);
    expect(store.updateJob(management, first, { version: 2, name: patched.name })).toEqual(error("VERSION_CONFLICT"));
    expect(value(store.updateJob(management, first, { version: 3, name: original.name })).version).toBe(4);
  });

  it("supports the last int32 version and no-ops there without wrapping effective writes", () => {
    const seed = createV1Seed();
    const max = 2147483647;
    seed.jobs[0].version = max - 1;
    const store = createJobMockStore(seed);
    const saved = value(store.updateJob(management, first, { version: max - 1, name: "Obra demo actualizada" }));
    expect(saved.version).toBe(max);
    expect(value(store.updateJob(management, first, { version: max, name: saved.name }))).toEqual(saved);
    expect(value(store.replaceAssignments(management, first, { ...replacement, version: max }))).toEqual(saved);
    expect(store.updateJob(management, first, { version: max, name: "Otro nombre" })).toEqual(error("INTERNAL_ERROR"));
    expect(store.replaceAssignments(management, first, { ...replacement, version: max, supervisorId: sup2 })).toEqual(error("INTERNAL_ERROR"));
    expect(value(store.getJob(management, first))).toEqual(saved);
  });

  it("retains inactive team members in detail and management filters, but not session scope or valid PUT inputs", () => {
    const store = createJobMockStore();
    store.fixtures.deactivateAccount(tech);
    store.fixtures.deactivateAccount(sup2);
    expect(store.getJob(technician, first)).toEqual(error("SESSION_REQUIRED"));
    expect(value(store.getJob(supervisor, first)).technicians).toEqual([{ id: tech, displayName: "Técnica de prueba", role: "technician", isActive: false }]);
    expect(value(store.getJob(management, second)).supervisor?.isActive).toBe(false);
    expect(ids(store.listJobs(management, { supervisorId: sup2 }))).toEqual([second]);
    expect(ids(store.listJobs(management, { technicianId: tech }))).toEqual([first, closed]);
    expect(value(store.getJob(management, first)).version).toBe(1);
    expect(store.replaceAssignments(management, first, replacement)).toEqual(validation("technicianIds.0"));
    expect(store.replaceAssignments(management, second, { ...replacement, supervisorId: sup2 })).toEqual({
      ok: false, error: { code: "VALIDATION_FAILED", details: [
        { field: "supervisorId", code: "OUT_OF_RANGE" }, { field: "technicianIds.0", code: "OUT_OF_RANGE" },
      ] },
    });
    expect(value(store.updateJob(management, first, { version: 1, name: "Nombre de prueba" })).version).toBe(2);
    expect(value(store.replaceAssignments(management, first, { ...replacement, version: 2, technicianIds: [] })).technicians).toEqual([]);
  });

  it.each([
    [{ supervisorId: 74 }, "supervisorId"],
    [{ supervisorId: tech2 }, "supervisorId"],
    [{ technicianIds: [74] }, "technicianIds.0"],
    [{ technicianIds: [sup2] }, "technicianIds.0"],
    [{ technicianIds: [tech, sup] }, "technicianIds.1"],
    [{ technicianIds: [inactive, sup] }, "technicianIds.1"],
    [{ technicianIds: [tech, tech] }, "technicianIds.1", "DUPLICATE"],
  ] as const)("rejects invalid full replacement %j without affecting detail or history", (...[patch, field, code]) => {
    const store = createJobMockStore();
    const before = value(store.getJob(management, first));
    const history = store.fixtures.assignmentHistory(first);
    expect(store.replaceAssignments(management, first, { ...replacement, ...patch })).toEqual(validation(field, code));
    expect(value(store.getJob(management, first))).toEqual(before);
    expect(store.fixtures.assignmentHistory(first)).toEqual(history);
  });

  it("closes the technician membership when the account becomes supervisor of the same job", () => {
    const seed = createV1Seed();
    seed.accounts.find(account => account.id === tech)!.role = "supervisor";
    const store = createJobMockStore(seed);
    const promoted = value(store.replaceAssignments(management, first, {
      ...replacement, supervisorId: tech, technicianIds: [],
    }));

    const decoded = decodeJobDetail(promoted, "management", first, "en_proceso");
    expect(decoded).toMatchObject({ supervisor: { id: tech, role: "supervisor" }, technicians: [] });
    expect(store.fixtures.assignmentHistory(first).filter(row => row.accountId === tech)).toEqual([
      { accountId: tech, role: "technician", assignedAt: initial, unassignedAt: promoted.updatedAt },
      { accountId: tech, role: "supervisor", assignedAt: promoted.updatedAt, unassignedAt: null },
    ]);
  });

  it("returns numerically ordered technician IDs of different lengths after PUT", () => {
    const seed = createV1Seed();
    const shortId = 42;
    seed.accounts.push({
      id: shortId, username: "tecnico.corto.demo", displayName: "Técnico Adicional Demo", role: "technician", isActive: true,
    });
    const store = createJobMockStore(seed);
    const saved = value(store.replaceAssignments(management, second, {
      version: 1, supervisorId: sup2, technicianIds: [tech, shortId],
    }));

    const decoded = decodeJobDetail(saved, "management", second, "en_proceso");
    expect(decoded.technicians.map(account => account.id)).toEqual([shortId, tech]);
  });

  it.each([
    ["supervisorId", sup, sup2],
    ["technicianId", tech, tech2],
  ] as const)("filters open jobs by current %s only after replacing the team", (filter, former, current) => {
    const store = createJobMockStore();
    value(store.replaceAssignments(management, first, { ...replacement, supervisorId: sup2, technicianIds: [tech2] }));

    expect(value(store.listJobs(management, { ...open, [filter]: former }))).toMatchObject({ items: [], total: 0 });
    const page = value(store.listJobs(management, { ...open, [filter]: current }));
    expect(page.items.map(item => item.id)).toEqual([first, second]);
    expect(page.total).toBe(2);
  });

  it("keeps immutable membership history and changes list, detail and agenda scope immediately", () => {
    const store = createJobMockStore();
    const before = store.fixtures.assignmentHistory(first);
    expect(store.getJob(supervisor2, first)).toEqual(error("NOT_FOUND"));
    expect(store.getJob(technician2, first)).toEqual(error("NOT_FOUND"));
    const changed = value(store.replaceAssignments(management, first, { ...replacement, supervisorId: sup2, technicianIds: [tech2] }));
    expect(changed.version).toBe(2);
    expect(store.getJob(supervisor, first)).toEqual(error("NOT_FOUND"));
    expect(store.getJob(technician, first)).toEqual(error("NOT_FOUND"));
    expect(ids(store.listJobs(supervisor))).toEqual([closed]);
    expect(ids(store.listJobs(technician))).toEqual([closed]);
    expect(ids(store.listAgenda(technician, open))).toEqual([]);
    expect(ids(store.listAgenda(management, { ...open, accountId: tech }))).toEqual([]);
    expect(ids(store.listAgenda(technician2, open))).toEqual([first, second]);
    expect(ids(store.listJobs(supervisor2))).toEqual([first, second]);
    expect(value(store.getJob(technician2, first))).toEqual(changed);
    const restored = value(store.replaceAssignments(management, first, { ...replacement, version: 2 }));
    expect(ids(store.listJobs(supervisor))).toEqual([first, closed]);
    expect(ids(store.listJobs(technician))).toEqual([first, closed]);
    expect(store.fixtures.assignmentHistory(first)).toEqual([
      ...before.map(row => ({ ...row, unassignedAt: changed.updatedAt })),
      { accountId: sup2, role: "supervisor", assignedAt: changed.updatedAt, unassignedAt: restored.updatedAt },
      { accountId: tech2, role: "technician", assignedAt: changed.updatedAt, unassignedAt: restored.updatedAt },
      ...before.map(row => ({ ...row, assignedAt: restored.updatedAt, unassignedAt: null })),
    ]);
    const addOnly = value(store.replaceAssignments(management, first, { ...replacement, version: 3, technicianIds: [tech, tech2] }));
    expect(store.fixtures.assignmentHistory(first).slice(-3)).toEqual([
      ...before.map(row => ({ ...row, assignedAt: restored.updatedAt })),
      { accountId: tech2, role: "technician", assignedAt: addOnly.updatedAt, unassignedAt: null },
    ]);
  });

  it("keeps PUT timestamps and assignment intervals non-decreasing when the clock steps back", () => {
    let time = Date.parse(changedAt);
    const store = createJobMockStore(undefined, { now: () => new Date(time) });
    const before = value(store.getJob(management, first));
    const changed = value(store.replaceAssignments(management, first, {
      version: before.version, supervisorId: sup2, technicianIds: [tech2],
    }));
    time -= 5;
    const restored = value(store.replaceAssignments(management, first, { ...replacement, version: changed.version }));

    expect(changed.version).toBe(before.version + 1);
    expect(restored.version).toBe(changed.version + 1);
    const history = store.fixtures.assignmentHistory(first);
    const ended = history.filter(row => row.unassignedAt !== null);
    expect(ended).toHaveLength(4);
    for (const row of ended) expect(row.unassignedAt! >= row.assignedAt).toBe(true);
    expect(changed.updatedAt).toBe(changedAt);
    expect(restored.updatedAt).toBe(changed.updatedAt);
    expect(history.filter(row => row.unassignedAt === null).map(row => row.assignedAt))
      .toEqual([restored.updatedAt, restored.updatedAt]);
    expect(value(store.getJob(management, first))).toEqual(restored);
  });
});

describe("assignable accounts and agenda", () => {
  it("applies assignable-account search before pagination and totals", () => {
    const page = value(createJobMockStore().listAssignableAccounts(management, { role: "technician", q: "Demo Dos", limit: 1 }));
    expect(page).toEqual({
      items: [{ id: tech2, displayName: "Técnico Demo Dos", role: "technician" }], total: 1, limit: 1, offset: 0,
    });
  });

  it("removes a technician from assignable-account search immediately after deactivation", () => {
    const store = createJobMockStore();
    const filters = { role: "technician", q: "Demo Dos" } as const;
    expect(ids(store.listAssignableAccounts(management, filters))).toEqual([tech2]);

    store.fixtures.deactivateAccount(tech2);

    expect(value(store.listAssignableAccounts(management, filters))).toEqual({ items: [], total: 0, limit: 20, offset: 0 });
  });

  it("projects active accounts by required role with literal display-name search and pagination", () => {
    const store = createJobMockStore();
    const page = value(store.listAssignableAccounts(management, { role: "technician" }));
    expect(page).toEqual({
      items: [
        { id: tech, displayName: "Técnica de prueba", role: "technician" },
        { id: tech2, displayName: "Técnico Demo Dos", role: "technician" },
      ],
      total: 2, limit: 20, offset: 0,
    });
    expect(decodeAssignablePage(page, { limit: 20, offset: 0 }, "technician")).toEqual(page);
    expect(ids(store.listAssignableAccounts(management, { role: "supervisor", q: "DEMO", limit: 1, offset: 1 }))).toEqual([sup]);
    for (const q of ["tecnico2.demo", "%", "_", "inactivo"]) {
      expect(ids(store.listAssignableAccounts(management, { role: "technician", q }))).toEqual([]);
    }
    expect(value(store.listAssignableAccounts(management, { role: "supervisor", limit: 100, offset: 2147483647 }))).toEqual({
      items: [], total: 2, limit: 100, offset: 2147483647,
    });
  });

  it("uses account IDs to break display-name ties and matches literal wildcards in labels", () => {
    const seed = createV1Seed();
    for (const account of seed.accounts.filter(account => account.id === tech || account.id === tech2)) {
      account.displayName = "Técnico Demo 50%_";
    }
    const store = createJobMockStore(seed);
    expect(ids(store.listAssignableAccounts(management, { role: "technician", q: "50%_" }))).toEqual([tech2, tech]);
  });

  it("preserves Unicode code-point order with search and pagination", () => {
    const seed = createV1Seed();
    const names = ["𝒜 B", "Ana B", "Ñ", "alba", "Álvaro", "𝒜", "O", "Ana", "ｚ", "Zoe", "𝒜 A", "N"];
    seed.accounts.push(...names.map((displayName, index) => ({
      id: 2000 + index, username: `ordering-${index}.demo`, displayName, role: "technician" as const, isActive: true,
    })));
    const store = createJobMockStore(seed);
    const filters = { role: "technician" } as const;
    const list = (options: Omit<AssignableAccountFilters<"technician">, "role"> = {}) =>
      value(store.listAssignableAccounts(management, { ...filters, ...options }));
    const labels = (page: ReturnType<typeof list>) => page.items.map(item => item.displayName);

    expect(labels(list())).toEqual([
      "Ana", "Ana B", "N", "O", "Técnica de prueba", "Técnico Demo Dos", "Zoe", "alba", "Álvaro", "Ñ", "ｚ", "𝒜", "𝒜 A", "𝒜 B",
    ]);
    expect(labels(list({ limit: 2, offset: 10 }))).toEqual(["ｚ", "𝒜"]);

    const filtered = list({ q: "A", limit: 2, offset: 1 });
    expect(labels(filtered)).toEqual(["Ana B", "Técnica de prueba"]);
    expect(filtered).toMatchObject({ total: 6, limit: 2, offset: 1 });
    expect(list({ q: "alvaro" })).toEqual({ items: [], total: 0, limit: 20, offset: 0 });
    expect(store.listAssignableAccounts(null, filters)).toEqual(error("SESSION_REQUIRED"));
    expect(store.listAssignableAccounts(technician, filters)).toEqual(error("FORBIDDEN"));
  });

  it.each([
    { actor: technician2, timing: "upcoming", now: initial },
    { actor: supervisor2, timing: "upcoming", now: initial },
    { actor: technician2, timing: "overdue", now: "2026-12-12T12:00:00.000Z" },
    { actor: supervisor2, timing: "overdue", now: "2026-12-12T12:00:00.000Z" },
  ])("includes an $timing open job in the assigned $actor.role's agenda without date bounds", ({ actor, now }) => {
    const store = createJobMockStore(undefined, { now: () => new Date(now) });

    expect(value(store.listAgenda(actor, open))).toMatchObject({
      items: [{ id: second, jobCode: "OBR-002" }], total: 1, limit: 20, offset: 0,
    });
  });

  it("returns global, selected and personal agendas, even with an advanced clock and no date bounds", () => {
    const store = createJobMockStore(undefined, { now: () => new Date("2050-01-01T00:00:00.000Z") });
    const page = value(store.listAgenda(management, open));
    expect(page).toMatchObject({ items: [{ id: first }, { id: second }], total: 2, limit: 20, offset: 0 });
    expect(page.items[0]).toEqual({
      id: first, jobCode: "OBR-001", name: "Mantención de cámara de frío N.° 1 (demo)", location: "Camino Demo km 3, Chillán",
      client: { id: client, name: "Agrícola Los Aromos Demo SpA" }, startDate: firstDate, endDate, status: "en_proceso",
    });
    expect(decodeAgendaItem(page.items[0], "en_proceso")).toEqual(page.items[0]);
    for (const [actor, otherActor] of [[supervisor, supervisor2], [technician, technician2]]) {
      expect(ids(store.listAgenda(actor, open))).toEqual([first]);
      expect(ids(store.listAgenda(actor, finished))).toEqual([closed]);
      expect(ids(store.listAgenda(management, { ...finished, accountId: actor.accountId }))).toEqual([closed]);
      expect(store.listAgenda(actor, { ...open, accountId: actor.accountId })).toEqual(error("FORBIDDEN"));
      expect(store.listAgenda(actor, { ...open, accountId: otherActor.accountId })).toEqual(error("FORBIDDEN"));
    }
    expect(ids(store.listAgenda(management, { ...open, accountId: sup2 }))).toEqual([second]);
    expect(ids(store.listAgenda(management, { ...open, accountId: tech2 }))).toEqual([second]);
    for (const accountId of [12, inactive, reader.accountId]) {
      expect(store.listAgenda(management, { ...open, accountId })).toEqual(validation("query.accountId"));
    }
  });

  it("filters the management agenda by selected account before pagination and totals", () => {
    const store = createJobMockStore();
    const page = value(store.listAgenda(management, { ...open, accountId: tech2, limit: 1 }));

    expect(page).toMatchObject({ items: [{ id: second, jobCode: "OBR-002" }], total: 1, limit: 1, offset: 0 });
  });

  it.each([
    { priorLogin: technician, newRole: "supervisor", team: { supervisorId: tech, technicianIds: [tech2] } },
    { priorLogin: supervisor, newRole: "technician", team: { supervisorId: sup2, technicianIds: [sup] } },
  ] as const)("keeps management memberships across a change to $newRole but scopes each login by its role", ({
    priorLogin, newRole, team,
  }) => {
    const { accountId } = priorLogin;
    const seed = createV1Seed();
    seed.accounts.find(account => account.id === accountId)!.role = newRole;
    const store = createJobMockStore(seed);
    value(store.replaceAssignments(management, second, { version: 1, ...team, technicianIds: [...team.technicianIds] }));

    const selected = value(store.listAgenda(management, { ...open, accountId }));
    expect(selected.items.map(item => item.id)).toEqual([first, second]);
    expect(selected.total).toBe(2);

    const newLogin = { accountId, role: newRole };
    for (const [actor, visible, hidden] of [[priorLogin, first, second], [newLogin, second, first]] as const) {
      expect(ids(store.listJobs(actor, open))).toEqual([visible]);
      expect(value(store.getJob(actor, visible)).id).toBe(visible);
      expect(store.getJob(actor, hidden)).toEqual(error("NOT_FOUND"));
      expect(ids(store.listAgenda(actor, open))).toEqual([visible]);
    }
  });

  it("shares register overlap, ID tie ordering and scoped pagination with agendas", () => {
    const seed = createV1Seed();
    seed.jobs[1].startDate = firstDate;
    seed.jobs[0].technicianIds.push(tech2);
    const store = createJobMockStore(seed);
    expect(ids(store.listAgenda(management, { ...open, from: endDate, to: endDate, limit: 100 }))).toEqual([second, first]);
    expect(ids(store.listAgenda(management, { ...open, from: "2026-12-05" }))).toEqual([second]);
    expect(ids(store.listAgenda(management, { ...open, to: "2026-11-22" }))).toEqual([]);
    expect(value(store.listAgenda(technician2, { ...open, limit: 1, offset: 1 }))).toMatchObject({
      items: [{ id: first }], total: 2, limit: 1, offset: 1,
    });
    expect(value(store.listAgenda(technician, { ...open, offset: 2147483647 }))).toEqual({
      items: [], total: 1, limit: 20, offset: 2147483647,
    });
  });
});

it("never aliases returned collections, details, history or receipts into store state", () => {
  const store = fresh();
  const created = value(store.createJob(management, { ...creation, technicianIds: [tech] }, receipt)).body;
  const clean = structuredClone(created);
  const paged = value(store.listJobs(management)).items[0];
  paged.client.name = "Cliente cambiado";
  paged.supervisor!.displayName = "Supervisor cambiado";
  value(store.listAgenda(management, open)).items[0].client.id = 99;
  value(store.listAssignableAccounts(management, { role: "technician" })).items[0].id = 98;
  store.fixtures.assignmentHistory(created.id)[0].unassignedAt = changedAt;
  created.client.id = 97;
  created.technicians[0].id = 96;
  value(store.createJob(management, creation, receipt)).body.supervisor.id = 95;
  expect(value(store.createJob(management, creation, receipt)).body).toEqual(clean);
  expect(value(store.getJob(technician, clean.id))).toEqual(clean);
  expect(ids(store.listAssignableAccounts(management, { role: "technician" }))).toEqual([tech, tech2]);
});

describe("operation authorization before parsing", () => {
  it("applies the operation-specific permission to an active session", () => {
    const store = createJobMockStore();
    expect(value(store.authorizeOperation(reader, "read"))).toEqual(reader);
    expect(store.authorizeOperation(warehouse, "read")).toEqual(error("FORBIDDEN"));
    expect(value(store.authorizeOperation(management, "manage"))).toEqual(management);
    expect(store.authorizeOperation(supervisor, "manage")).toEqual(error("FORBIDDEN"));
    expect(value(store.authorizeOperation(supervisor, "agenda"))).toEqual(supervisor);
    expect(store.authorizeOperation(reader, "agenda")).toEqual(error("FORBIDDEN"));
    expect(store.authorizeOperation(null, "read")).toEqual(error("SESSION_REQUIRED"));
    store.fixtures.deactivateAccount(management.accountId);
    expect(store.authorizeOperation(management, "manage")).toEqual(error("SESSION_REQUIRED"));
  });
});

describe("lazy create receipts", () => {
  it("evaluates lazy input only for an authorized create without a receipt", () => {
    const store = fresh();
    const invalidInput = () => { throw new Error("Invalid create payload"); };
    expect(store.createJob(reader, invalidInput, receipt)).toEqual(error("FORBIDDEN"));
    expect(() => store.createJob(management, invalidInput, receipt)).toThrow("Invalid create payload");

    let evaluations = 0;
    const saved = value(store.createJob(management, () => {
      evaluations++;
      return creation;
    }, receipt));
    expect(saved.replayed).toBe(false);
    expect(saved.body).toEqual(value(store.getJob(management, saved.body.id)));
    expect(evaluations).toBe(1);
    expect(value(store.createJob(management, invalidInput, receipt))).toEqual({ ...saved, replayed: true });
    expect(store.createJob(management, invalidInput, { ...receipt, fingerprint: "changed" }))
      .toEqual(error("IDEMPOTENCY_KEY_REUSED"));
  });
});
