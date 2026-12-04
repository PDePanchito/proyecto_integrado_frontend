import type {
  AccountIdentity, AgendaItem, AssignableAccount, AssignmentRole, JobAssignment, JobDetail, JobId,
  JobPage, JobReadRole, JobStatus, JobSummary, Pagination,
} from "./job";
import { isJobStatus } from "./job-query";
import { isBusinessDate, isInt32, isRecord, jobCodePattern } from "./job-validation";

const agendaFields = ["id", "jobCode", "name", "location", "client", "startDate", "endDate", "status"];
const summaryFields = [...agendaFields, "budget", "version"];
const detailFields = [...summaryFields, "description", "closedAt", "createdAt", "updatedAt"];

function hasFields(value: Record<string, unknown>, fields: readonly string[]) {
  return Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function withoutBudgetId(body: unknown): unknown {
  // D3 Impacto en inventario / archivos / D6 / D8 / D10 / D12 allows older clients to ignore nullable budgetId.
  if (!isRecord(body) || !Object.hasOwn(body, "budgetId") || !(body.budgetId === null || isInt32(body.budgetId))) {
    return body;
  }
  const copy = { ...body };
  delete copy.budgetId;
  return copy;
}

const text = (value: unknown): value is string => typeof value === "string";
function isStoredText(value: unknown, max: number) {
  return text(value) && value.length > 0 && value === value.trim() && !/\p{Cc}/u.test(value) && [...value].length <= max;
}

function isTimestamp(value: unknown): value is string {
  // D3 Create and detail JSON specifies UTC ISO 8601.
  return text(value) && isBusinessDate(value.slice(0, 10)) &&
    /^T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]+)?(?:Z|\+00:00)$/.test(value.slice(10)) &&
    Number.isFinite(Date.parse(value));
}

function hasAgendaValues(value: Record<string, unknown>) {
  return isInt32(value.id) && text(value.jobCode) && jobCodePattern.test(value.jobCode) &&
    isStoredText(value.name, 200) && isStoredText(value.location, 500) && isJobStatus(value.status) &&
    isBusinessDate(value.startDate) && isBusinessDate(value.endDate) && value.endDate >= value.startDate &&
    isRecord(value.client) && hasFields(value.client, ["id", "name"]) &&
    isInt32(value.client.id) && isStoredText(value.client.name, 200);
}

function hasAccountIdentity(value: Record<string, unknown>) {
  return isInt32(value.id) && text(value.displayName) && value.displayName.trim().length > 0;
}

function isSummarySupervisor(value: unknown): value is AccountIdentity {
  return isRecord(value) && hasFields(value, ["id", "displayName"]) && hasAccountIdentity(value);
}

function isAssignment<R extends AssignmentRole>(value: unknown, role: R): value is JobAssignment<R> {
  return isRecord(value) && hasFields(value, ["id", "displayName", "role", "isActive"]) &&
    hasAccountIdentity(value) && value.role === role && typeof value.isActive === "boolean";
}

export function decodeAgendaItem(body: unknown, status: JobStatus): AgendaItem {
  if (!isRecord(body) || !hasFields(body, agendaFields) || !hasAgendaValues(body) || body.status !== status) {
    throw new Error("Invalid agenda item");
  }
  return body as AgendaItem;
}

export function decodeJobSummary<R extends JobReadRole>(input: unknown, role: R, status: JobStatus): JobSummary<R> {
  const body = withoutBudgetId(input);
  const hasSupervisor = role === "management" || role === "supervisor";
  const fields = hasSupervisor ? [...summaryFields, "supervisor"] : summaryFields;
  if (!isRecord(body) || !hasFields(body, fields) || !hasAgendaValues(body) ||
      body.status !== status || body.budget !== null || !isInt32(body.version) ||
      (hasSupervisor && !isSummarySupervisor(body.supervisor))) {
    throw new Error("Invalid job summary");
  }
  return body as JobSummary<R>;
}

export function decodeJobDetail<R extends JobReadRole>(input: unknown, role: R, id?: JobId, status?: JobStatus): JobDetail<R> {
  const body = withoutBudgetId(input);
  const operational = role !== "finance" && role !== "reader";
  // D3 Create and detail JSON defines complete projections, including the current budget placeholder.
  const fields = operational ? [...detailFields, "supervisor", "technicians"] : detailFields;
  if (!isRecord(body) || !hasFields(body, fields) || !hasAgendaValues(body) ||
      (id !== undefined && body.id !== id) || (status !== undefined && body.status !== status) ||
      body.budget !== null || !isInt32(body.version) ||
      !(body.description === null || isStoredText(body.description, 500)) ||
      !(body.closedAt === null || (body.status === "finalizada" && isTimestamp(body.closedAt))) ||
      !isTimestamp(body.createdAt) || !isTimestamp(body.updatedAt)) {
    throw new Error("Invalid job detail");
  }
  if (operational) {
    if (!isAssignment(body.supervisor, "supervisor") || !Array.isArray(body.technicians) || body.technicians.length > 100) {
      throw new Error("Invalid job team");
    }
    let previousId = 0;
    for (const technician of body.technicians) {
      if (!isAssignment(technician, "technician") || technician.id === body.supervisor.id || technician.id <= previousId) {
        throw new Error("Invalid job technician");
      }
      previousId = technician.id;
    }
  }
  return body as JobDetail<R>;
}

export function decodeAssignableAccount<R extends AssignmentRole>(body: unknown, role: R): AssignableAccount<R> {
  if (!isRecord(body) || !hasFields(body, ["id", "displayName", "role"]) || !hasAccountIdentity(body) || body.role !== role) {
    throw new Error("Invalid assignable account");
  }
  return body as AssignableAccount<R>;
}

export function decodeJobPage<T extends { id: number }>(body: unknown, { limit, offset }: Pagination, decodeItem: (item: unknown) => T): JobPage<T> {
  if (!isRecord(body) || !hasFields(body, ["items", "total", "limit", "offset"]) || !Array.isArray(body.items) ||
      typeof body.total !== "number" || !Number.isSafeInteger(body.total) || body.total < 0 ||
      body.limit !== limit || body.offset !== offset || body.items.length !== Math.max(0, Math.min(limit, body.total - offset))) {
    throw new Error("Invalid paginated response");
  }
  const items = body.items.map(decodeItem);
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error("Duplicate record ID in page");
  return { items, total: body.total, limit, offset };
}
