import type {
  AgendaFilters, AssignableAccountFilters, CreateJobInput, JobFilters, ReplaceJobAssignmentsInput, UpdateJobInput,
} from "../job";

export const maxId = 2_147_483_647;
type IssueCode = "REQUIRED" | "INVALID_TYPE" | "INVALID_FORMAT" | "OUT_OF_RANGE" | "UNEXPECTED_PARAMETER" | "DUPLICATE";

export class MockHttpError extends Error {
  constructor(readonly status: number, readonly envelope: { code: string; details?: { field: string; code: IssueCode }[] }) {
    super(envelope.code);
  }
}

export function reject(status: number, code: string): never {
  throw new MockHttpError(status, { code });
}

// Validation and safe errors: use the wire field name, never echo submitted keys or values.
// Mock-only: stop at the first structural issue. The store may report several eligibility issues.
export function invalid(field: string, code: IssueCode): never {
  throw new MockHttpError(400, { code: "VALIDATION_FAILED", details: [{ field, code }] });
}

function present(value: unknown, field: string) {
  if (value === undefined) invalid(field, "REQUIRED");
  return value;
}

function string(value: unknown, field: string) {
  present(value, field);
  if (typeof value !== "string") invalid(field, "INVALID_TYPE");
  return value;
}

function text(value: unknown, field: string, max: number) {
  const normalized = string(value, field).trim();
  if (/\p{Cc}/u.test(normalized)) invalid(field, "INVALID_FORMAT");
  if (normalized.length > max) invalid(field, "OUT_OF_RANGE");
  return normalized;
}

function requiredText(value: unknown, field: string, max: number) {
  if (value === null) invalid(field, "REQUIRED");
  return text(value, field, max) || invalid(field, "REQUIRED");
}

function description(value: unknown) {
  return value === null ? null : text(value, "description", 500) || null;
}

function integer(value: unknown, field: string, min = 1, max = maxId) {
  present(value, field);
  if (typeof value !== "number") invalid(field, "INVALID_TYPE");
  if (!Number.isInteger(value) || value < min || value > max) invalid(field, "OUT_OF_RANGE");
  return value;
}

function date(value: unknown, field: string) {
  const day = string(value, field);
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day)) invalid(field, "INVALID_FORMAT");
  const instant = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(instant.getTime()) || instant.toISOString().slice(0, 10) !== day) invalid(field, "INVALID_FORMAT");
  return day;
}

function object(value: unknown, allowed: readonly string[]) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid("body", "INVALID_TYPE");
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) invalid("body", "UNEXPECTED_PARAMETER");
  }
  return value as Record<string, unknown>;
}

function technicians(value: unknown) {
  present(value, "technicianIds");
  if (!Array.isArray(value)) invalid("technicianIds", "INVALID_TYPE");
  if (value.length > 100) invalid("technicianIds", "OUT_OF_RANGE");
  // The store checks duplicates and cross-role collisions using the original slot order.
  return value.map((id, index) => integer(id, `technicianIds.${index}`));
}

const metadata = ["name", "description", "location", "clientId", "startDate", "endDate"];
const team = ["supervisorId", "technicianIds"];

function jobCode(value: unknown) {
  const normalized = string(value, "jobCode").trim();
  if (!normalized) invalid("jobCode", "REQUIRED");
  if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(normalized)) invalid("jobCode", "INVALID_FORMAT");
  return normalized;
}

export function createInput(body: unknown): CreateJobInput {
  const raw = object(body, ["jobCode", ...metadata, ...team]);
  return {
    jobCode: jobCode(raw.jobCode),
    name: requiredText(raw.name, "name", 200),
    location: requiredText(raw.location, "location", 500),
    description: raw.description === undefined ? null : description(raw.description),
    clientId: integer(raw.clientId, "clientId"),
    startDate: date(raw.startDate, "startDate"),
    endDate: date(raw.endDate, "endDate"),
    supervisorId: integer(raw.supervisorId, "supervisorId"),
    technicianIds: raw.technicianIds === undefined ? [] : technicians(raw.technicianIds),
  };
}

export function patchInput(body: unknown): UpdateJobInput {
  const raw = object(body, ["version", ...metadata]);
  const patch: UpdateJobInput = { version: integer(raw.version, "version") };
  if (Object.keys(raw).length === 1) invalid("body", "REQUIRED");
  if (raw.name !== undefined) patch.name = requiredText(raw.name, "name", 200);
  if (raw.location !== undefined) patch.location = requiredText(raw.location, "location", 500);
  if (raw.description !== undefined) patch.description = description(raw.description);
  if (raw.clientId !== undefined) patch.clientId = integer(raw.clientId, "clientId");
  if (raw.startDate !== undefined) patch.startDate = date(raw.startDate, "startDate");
  if (raw.endDate !== undefined) patch.endDate = date(raw.endDate, "endDate");
  // PATCH, assignments and versions: the store validates the merged interval.
  return patch;
}

export function assignmentInput(body: unknown): ReplaceJobAssignmentsInput {
  const raw = object(body, ["version", ...team]);
  return {
    version: integer(raw.version, "version"),
    supervisorId: integer(raw.supervisorId, "supervisorId"),
    technicianIds: technicians(raw.technicianIds),
  };
}

export function createKey(raw: string | null) {
  if (!raw) invalid("Idempotency-Key", "REQUIRED");
  // Validation and safe errors specifies UUID grammar without restricting the UUID version.
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(raw)) invalid("Idempotency-Key", "INVALID_FORMAT");
  return raw.toLowerCase();
}

// Job list and filters / Agenda and form lookups: accept only documented scalar parameters.
function query(params: URLSearchParams, allowed: readonly string[]) {
  for (const key of params.keys()) {
    if (!allowed.includes(key)) invalid("query", "UNEXPECTED_PARAMETER");
  }
  return (key: string) => {
    const values = params.getAll(key);
    if (values.length > 1) invalid(`query.${key}`, "INVALID_TYPE");
    return values.at(0);
  };
}

type ReadParam = ReturnType<typeof query>;
const paginationKeys = ["limit", "offset"];
const scheduleKeys = ["from", "to", "status"];

function queryInteger(read: ReadParam, key: string, min = 1, max = maxId) {
  const value = read(key);
  if (value === undefined) return;
  if (!/^\d+$/.test(value)) invalid(`query.${key}`, "INVALID_FORMAT");
  return integer(Number(value), `query.${key}`, min, max);
}

function pagination(read: ReadParam) {
  return { limit: queryInteger(read, "limit", 1, 100), offset: queryInteger(read, "offset", 0) };
}

function search(read: ReadParam) {
  const value = read("q");
  return value === undefined ? undefined : requiredText(value, "query.q", 100);
}

function schedule(read: ReadParam): Pick<JobFilters, "from" | "to" | "status" | "limit" | "offset"> {
  const rawFrom = read("from");
  const rawTo = read("to");
  const from = rawFrom === undefined ? undefined : date(rawFrom, "query.from");
  const to = rawTo === undefined ? undefined : date(rawTo, "query.to");
  if (from !== undefined && to !== undefined && to < from) invalid("query.to", "OUT_OF_RANGE");
  const status = read("status");
  if (status !== undefined && status !== "en_proceso" && status !== "finalizada") invalid("query.status", "INVALID_FORMAT");
  return { from, to, status, ...pagination(read) };
}

export function listQuery(params: URLSearchParams): JobFilters {
  const read = query(params, [...paginationKeys, ...scheduleKeys, "q", "clientId", "supervisorId", "technicianId"]);
  return {
    ...schedule(read), q: search(read), clientId: queryInteger(read, "clientId"),
    supervisorId: queryInteger(read, "supervisorId"), technicianId: queryInteger(read, "technicianId"),
  };
}

export function agendaQuery(params: URLSearchParams): AgendaFilters {
  const read = query(params, [...paginationKeys, ...scheduleKeys, "accountId"]);
  const filters = schedule(read);
  return { ...filters, status: filters.status ?? "en_proceso", accountId: queryInteger(read, "accountId") };
}

export function accountsQuery(params: URLSearchParams): AssignableAccountFilters {
  const read = query(params, [...paginationKeys, "q", "role"]);
  const role = present(read("role"), "query.role");
  if (role !== "supervisor" && role !== "technician") invalid("query.role", "INVALID_FORMAT");
  return { role, q: search(read), ...pagination(read) };
}
