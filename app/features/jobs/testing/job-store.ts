import type {
  AgendaFilters, AgendaItem, AssignableAccountFilters, AssignmentRole, CreateJobInput, DateFilters,
  JobDetail, JobFilters, JobPage, JobReadRole, JobSummary, OperationalJobDetail, Pagination,
  ReplaceJobAssignmentsInput, UpdateJobInput,
} from "../job";
import { createV1Seed, jobIds, OMEGA_D3_MOCK_ONLY_V1, type AccountRole, type JobMockSeed, type SeedJob } from "./job.fixtures";

export type MockActor = { accountId: number; role: AccountRole };
type Actor = MockActor | null | undefined;
type ErrorCode = "SESSION_REQUIRED" | "FORBIDDEN" | "NOT_FOUND" | "JOB_CODE_TAKEN" | "JOB_CLOSED" |
  "VERSION_CONFLICT" | "JOB_CLIENT_LOCKED" | "IDEMPOTENCY_KEY_REUSED" | "INTERNAL_ERROR";
type Issue = { field: string; code: "OUT_OF_RANGE" | "DUPLICATE" };
export type StoreError = { code: ErrorCode } | { code: "VALIDATION_FAILED"; details: Issue[] };
type Failure = { ok: false; error: StoreError };
export type StoreResult<T> = { ok: true; value: T } | Failure;
type BudgetPlaceholder<T> = T & { budget: null };
type CreateResult = { body: BudgetPlaceholder<OperationalJobDetail>; replayed: boolean };

type ReceiptInput = {
  key: string;
  // D3 Concurrency and idempotency: caller fingerprints method/path/payload, ignoring object
  // key order but preserving array order, scalar values and omitted vs. null fields.
  fingerprint: string;
};
type Membership = { accountId: number; role: AssignmentRole; assignedAt: string; unassignedAt: string | null };
type StoredJob = Omit<SeedJob, "supervisorId" | "technicianIds"> & { assignments: Membership[] };
type Metadata = Required<Omit<CreateJobInput, "jobCode" | "supervisorId" | "technicianIds">>;

const maxInt32 = 2147483647;
const ok = <T>(value: T): StoreResult<T> => ({ ok: true, value });
const fail = (code: ErrorCode): Failure => ({ ok: false, error: { code } });
const invalid = (...details: Issue[]): Failure => ({ ok: false, error: { code: "VALIDATION_FAILED", details } });
const range = (field: string): Issue => ({ field, code: "OUT_OF_RANGE" });
const isAssignmentRole = (role: AccountRole): role is AssignmentRole => role === "supervisor" || role === "technician";
const current = (row: Membership) => row.unassignedAt === null;

function team(supervisorId: number, technicianIds: readonly number[], assignedAt: string): Membership[] {
  return [
    { accountId: supervisorId, role: "supervisor", assignedAt, unassignedAt: null },
    ...technicianIds.map(accountId => ({ accountId, role: "technician" as const, assignedAt, unassignedAt: null })),
  ];
}

function hasMember(job: StoredJob, accountId: number, role: AssignmentRole) {
  return job.assignments.some(row => current(row) && row.accountId === accountId && row.role === role);
}

function overlaps(job: StoredJob, { from, to }: DateFilters) {
  return (from === undefined || job.endDate >= from) && (to === undefined || job.startDate <= to);
}

function matchesText(q: string | undefined, ...values: string[]) {
  return q === undefined || values.some(value => value.toLowerCase().includes(q.trim().toLowerCase()));
}

// Compare Unicode code points to mirror production PostgreSQL's C.UTF-8 collation.
function compareCodePoints(a: string, b: string) {
  const sharedLength = Math.min(a.length, b.length);
  for (let i = 0; i < sharedLength;) {
    const left = a.codePointAt(i)!;
    const right = b.codePointAt(i)!;
    if (left !== right) return left - right;
    i += left > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

function jobOrder(a: StoredJob, b: StoredJob) {
  const bucket = Number(a.status === "finalizada") - Number(b.status === "finalizada");
  return bucket || a.startDate.localeCompare(b.startDate) || a.id - b.id;
}

function paginate<T, U>(rows: T[], { limit = 20, offset = 0 }: Partial<Pagination>, project: (row: T) => U): JobPage<U> {
  return { items: rows.slice(offset, offset + limit).map(project), total: rows.length, limit, offset };
}

function description(value: string | null = null) {
  return value?.trim() || null;
}

export type JobMockStore = ReturnType<typeof createJobMockStore>;

export function createJobMockStore(seed = createV1Seed(), options?: { now?: () => Date }) {
  const copy: JobMockSeed = structuredClone(seed);
  const accounts = new Map(copy.accounts.map(account => [account.id, account]));
  const clients = new Map(copy.clients.map(client => [client.id, client]));
  const jobs = new Map(copy.jobs.map(({ supervisorId, technicianIds, ...job }) => [
    job.id, { ...job, assignments: team(supervisorId, technicianIds, job.createdAt) } satisfies StoredJob,
  ]));
  const receipts = new Map<string, { fingerprint: string; body: CreateResult["body"] }>();
  let nextJobId = Math.max(...Object.values(jobIds)) + 1;
  let tick = Date.parse("2026-12-05T12:00:00.000Z");
  const now = options?.now ?? (() => new Date(tick++));
  // Seeded timestamps also count so a rollback cannot end a membership before it began.
  let lastTimestamp = copy.jobs.reduce((latest, job) =>
    Math.max(latest, Date.parse(job.createdAt), Date.parse(job.updatedAt)), -Infinity);
  const timestamp = () => {
    lastTimestamp = Math.max(lastTimestamp, now().getTime());
    return new Date(lastTimestamp).toISOString();
  };

  function authorize(actor: Actor, allowed: (role: AccountRole) => boolean): StoreResult<MockActor> {
    if (!actor || !accounts.get(actor.accountId)?.isActive) return fail("SESSION_REQUIRED");
    // D3 role matrix: use roleAtLogin for the actor, current role for assignment targets.
    return allowed(actor.role) ? ok(actor) : fail("FORBIDDEN");
  }

  const read = (role: AccountRole) => role !== "warehouse";
  const manage = (role: AccountRole) => role === "management";
  const agenda = (role: AccountRole) => manage(role) || isAssignmentRole(role);
  const inScope = (job: StoredJob, actor: MockActor) =>
    !isAssignmentRole(actor.role) || hasMember(job, actor.accountId, actor.role);

  function agendaItem(job: StoredJob): AgendaItem {
    const { id, jobCode, name, location, clientId, startDate, endDate, status } = job;
    return { id, jobCode, name, location, client: { id: clientId, name: clients.get(clientId)!.legalName }, startDate, endDate, status };
  }

  function identity({ accountId }: Membership) {
    return { id: accountId, displayName: accounts.get(accountId)!.displayName };
  }

  function supervisor(job: StoredJob) {
    // A valid seed and every replacement have exactly one current supervisor.
    return job.assignments.find(row => current(row) && row.role === "supervisor")!;
  }

  function summary(job: StoredJob, role: AccountRole): BudgetPlaceholder<JobSummary> {
    const basic = { ...agendaItem(job), budget: null, version: job.version };
    return role === "management" || role === "supervisor" ? { ...basic, supervisor: identity(supervisor(job)) } : basic;
  }

  function assignment<R extends AssignmentRole>(row: Membership, role: R) {
    return { ...identity(row), role, isActive: accounts.get(row.accountId)!.isActive };
  }

  function basicDetail(job: StoredJob): BudgetPlaceholder<JobDetail<"finance">> {
    const { description, closedAt, version, createdAt, updatedAt } = job;
    return { ...agendaItem(job), description, closedAt, version, createdAt, updatedAt, budget: null };
  }

  function operationalDetail(job: StoredJob): CreateResult["body"] {
    return {
      ...basicDetail(job),
      supervisor: assignment(supervisor(job), "supervisor"),
      technicians: job.assignments.filter(row => current(row) && row.role === "technician")
        .sort((a, b) => a.accountId - b.accountId).map(row => assignment(row, "technician")),
    };
  }

  function eligible(id: number, role: AssignmentRole) {
    const account = accounts.get(id);
    return account?.isActive && account.role === role;
  }

  function teamFailure(supervisorId: number, technicianIds: readonly number[]) {
    if (technicianIds.length > 100) return invalid(range("technicianIds"));
    // D3 safe errors specify one technician-slot issue for a cross-role collision.
    const collision = technicianIds.indexOf(supervisorId);
    if (collision >= 0) return invalid(range(`technicianIds.${collision}`));

    const issues: Issue[] = [];
    if (!eligible(supervisorId, "supervisor")) issues.push(range("supervisorId"));
    const seen = new Set<number>();
    technicianIds.forEach((id, index) => {
      const field = `technicianIds.${index}`;
      if (seen.has(id)) issues.push({ field, code: "DUPLICATE" });
      else if (!eligible(id, "technician")) issues.push(range(field));
      seen.add(id);
    });
    if (issues.length) return invalid(...issues);
  }

  function activeClient(id: number) {
    const client = clients.get(id);
    return client && client.deletedAt == null;
  }

  // D3 PATCH, assignments and versions: closed wins even for a stale no-op.
  function openJob(id: number | undefined): StoreResult<StoredJob> {
    const job = id === undefined ? undefined : jobs.get(id);
    if (!job) return fail("NOT_FOUND");
    return job.status === "finalizada" ? fail("JOB_CLOSED") : ok(job);
  }

  function write(job: StoredJob, apply: (updatedAt: string) => void): StoreResult<CreateResult["body"]> {
    // D3 Validation and safe errors: versions are PostgreSQL integers and never wrap.
    if (job.version === maxInt32) return fail("INTERNAL_ERROR");
    const updatedAt = timestamp();
    apply(updatedAt);
    job.version++;
    job.updatedAt = updatedAt;
    return ok(operationalDetail(job));
  }

  return {
    marker: OMEGA_D3_MOCK_ONLY_V1,

    // Transport and session: check the active account and operation before parsing service input.
    authorizeOperation(actor: Actor, operation: "read" | "manage" | "agenda") {
      return authorize(actor, { read, manage, agenda }[operation]);
    },

    listJobs(actor: Actor, filters: JobFilters = {}): StoreResult<JobPage<BudgetPlaceholder<JobSummary>>> {
      const auth = authorize(actor, read);
      if (!auth.ok) return auth;
      const { role } = auth.value;
      const { status, clientId, q, supervisorId, technicianId } = filters;
      if (!manage(role) && (supervisorId !== undefined || technicianId !== undefined)) return fail("FORBIDDEN");
      const rows = [...jobs.values()].filter(job => inScope(job, auth.value))
        .filter(job =>
          (status === undefined || job.status === status) &&
          (clientId === undefined || job.clientId === clientId) &&
          overlaps(job, filters) &&
          matchesText(q, job.jobCode, job.name, clients.get(job.clientId)!.legalName) &&
          (supervisorId === undefined || hasMember(job, supervisorId, "supervisor")) &&
          (technicianId === undefined || hasMember(job, technicianId, "technician")),
        ).sort(jobOrder);
      return ok(paginate(rows, filters, job => summary(job, role)));
    },

    getJob(actor: Actor, id: number | undefined): StoreResult<BudgetPlaceholder<JobDetail<JobReadRole>>> {
      const auth = authorize(actor, read);
      if (!auth.ok) return auth;
      const job = id === undefined ? undefined : jobs.get(id);
      if (!job || !inScope(job, auth.value)) return fail("NOT_FOUND");
      const { role } = auth.value;
      return ok(role === "finance" || role === "reader" ? basicDetail(job) : operationalDetail(job));
    },

    createJob(actor: Actor, input: CreateJobInput | (() => CreateJobInput), { key, fingerprint }: ReceiptInput): StoreResult<CreateResult> {
      const auth = authorize(actor, manage);
      if (!auth.ok) return auth;
      const receiptKey = `${auth.value.accountId}:${key.toLowerCase()}`;
      const receipt = receipts.get(receiptKey);
      if (receipt) {
        return receipt.fingerprint === fingerprint
          ? ok({ body: structuredClone(receipt.body), replayed: true })
          : fail("IDEMPOTENCY_KEY_REUSED");
      }
      // Concurrency and idempotency: a reused key conflicts even if the changed payload is invalid.
      const data = typeof input === "function" ? input() : input;
      const { name, location, clientId, startDate, endDate, supervisorId, technicianIds = [] } = data;
      const jobCode = data.jobCode.trim();
      if (!activeClient(clientId)) return invalid(range("clientId"));
      if (endDate < startDate) return invalid(range("endDate"));
      const failure = teamFailure(supervisorId, technicianIds);
      if (failure) return failure;
      if ([...jobs.values()].some(job => job.jobCode === jobCode)) return fail("JOB_CODE_TAKEN");

      while (jobs.has(nextJobId)) nextJobId++;
      const id = nextJobId++;
      const createdAt = timestamp();
      const job: StoredJob = {
        id, jobCode, name: name.trim(), location: location.trim(), clientId, startDate, endDate,
        description: description(data.description),
        assignments: team(supervisorId, technicianIds, createdAt), status: "en_proceso", closedAt: null,
        hasOperationalReferences: false, createdAt, updatedAt: createdAt, version: 1,
      };
      const body = operationalDetail(job);
      receipts.set(receiptKey, { fingerprint, body: structuredClone(body) });
      jobs.set(id, job);
      return ok({ body, replayed: false });
    },

    updateJob(actor: Actor, id: number | undefined, input: UpdateJobInput): StoreResult<CreateResult["body"]> {
      const auth = authorize(actor, manage);
      if (!auth.ok) return auth;
      const result = openJob(id);
      if (!result.ok) return result;
      const job = result.value;
      if (input.version !== job.version) return fail("VERSION_CONFLICT");
      const clientId = input.clientId ?? job.clientId;
      const changingClient = clientId !== job.clientId;
      if (changingClient && job.hasOperationalReferences) return fail("JOB_CLIENT_LOCKED");
      if (changingClient && !activeClient(clientId)) return invalid(range("clientId"));
      const patch: Metadata = {
        clientId, name: input.name?.trim() ?? job.name, location: input.location?.trim() ?? job.location,
        startDate: input.startDate ?? job.startDate, endDate: input.endDate ?? job.endDate,
        description: input.description === undefined ? job.description : description(input.description),
      };
      if (patch.endDate < patch.startDate) return invalid(range("endDate"));
      if ((Object.keys(patch) as (keyof Metadata)[]).every(key => patch[key] === job[key])) {
        return ok(operationalDetail(job));
      }
      return write(job, () => Object.assign(job, patch));
    },

    replaceAssignments(actor: Actor, id: number | undefined, input: ReplaceJobAssignmentsInput): StoreResult<CreateResult["body"]> {
      const auth = authorize(actor, manage);
      if (!auth.ok) return auth;
      const result = openJob(id);
      if (!result.ok) return result;
      const job = result.value;
      const { version, supervisorId, technicianIds } = input;
      if (version !== job.version) return fail("VERSION_CONFLICT");
      const failure = teamFailure(supervisorId, technicianIds);
      if (failure) return failure;

      const before = job.assignments.filter(current);
      const requested = new Map<number, AssignmentRole>([[supervisorId, "supervisor"]]);
      for (const id of technicianIds) requested.set(id, "technician");
      const removed = before.filter(row => requested.get(row.accountId) !== row.role);
      const added = [...requested].filter(([id, role]) => !hasMember(job, id, role));
      if (!removed.length && !added.length) return ok(operationalDetail(job));

      return write(job, updatedAt => {
        for (const row of removed) row.unassignedAt = updatedAt;
        for (const [accountId, role] of added) {
          job.assignments.push({ accountId, role, assignedAt: updatedAt, unassignedAt: null });
        }
      });
    },

    listAssignableAccounts<R extends AssignmentRole>(actor: Actor, filters: AssignableAccountFilters<R>) {
      const auth = authorize(actor, manage);
      if (!auth.ok) return auth;
      const { role, q } = filters;
      const rows = [...accounts.values()].filter(account => account.isActive && account.role === role && matchesText(q, account.displayName))
        .sort((a, b) => compareCodePoints(a.displayName, b.displayName) || a.id - b.id);
      return ok(paginate(rows, filters, ({ id, displayName }) => ({ id, displayName, role })));
    },

    listAgenda(actor: Actor, filters: AgendaFilters): StoreResult<JobPage<AgendaItem>> {
      const auth = authorize(actor, agenda);
      if (!auth.ok) return auth;
      const { accountId } = filters;
      if (accountId !== undefined) {
        if (!manage(auth.value.role)) return fail("FORBIDDEN");
        const account = accounts.get(accountId);
        if (!account?.isActive || !isAssignmentRole(account.role)) return invalid(range("query.accountId"));
      }
      // D3 Agenda uses the current account role for eligibility, not to filter its assignments.
      // The D3 agenda requires explicit status. Omitting it is a 400 at the HTTP layer.
      const rows = [...jobs.values()].filter(job => accountId === undefined
        ? inScope(job, auth.value)
        : job.assignments.some(row => current(row) && row.accountId === accountId))
        .filter(job => job.status === filters.status && overlaps(job, filters)).sort(jobOrder);
      return ok(paginate(rows, filters, agendaItem));
    },

    // Test setup only. Closure and account administration are not D3 operations.
    fixtures: {
      closeJob(id: number, closedAt: string) {
        const job = jobs.get(id)!;
        job.status = "finalizada";
        job.closedAt = closedAt;
      },
      deactivateAccount(id: number) {
        accounts.get(id)!.isActive = false;
      },
      assignmentHistory(id: number) {
        return structuredClone(jobs.get(id)!.assignments);
      },
    },
  };
}
