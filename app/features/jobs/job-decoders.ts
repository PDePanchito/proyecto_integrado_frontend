import { captureArray, captureFields, checkNameOrder, decodePageProjection, isStoredText, utcInstant, isUtcTimestamp } from "../../lib/http/response-data";
import type {
  AccountIdentity, AgendaItem, AssignableAccount, AssignmentRole, DateFilters, JobDetail, JobFilters, JobId,
  JobPage, JobReadRole, JobStatus, JobSummary, Pagination,
} from "./job";
import { isJobStatus } from "./job-query";
import { isBusinessDate, isInt32, jobCodePattern, maxInt32 } from "./job-validation";

const agendaFields = ["id", "jobCode", "name", "location", "client", "startDate", "endDate", "status"];
const summaryFields = [...agendaFields, "budget", "version"];
const detailFields = [...summaryFields, "description", "closedAt", "createdAt", "updatedAt"];

function captureJob(input: unknown, fields: readonly string[], acceptsBudgetId = false) {
  // D3 downstream integration allows older clients to ignore a nullable budgetId.
  const captured = captureFields(input, fields, { optional: acceptsBudgetId ? ["budgetId"] : [] });
  if (Object.hasOwn(captured, "budgetId") && captured.budgetId !== null && !isInt32(captured.budgetId)) {
    throw new Error("Invalid job budget ID");
  }
  delete captured.budgetId;
  captured.client = captureFields(captured.client, ["id", "name"]);
  return captured;
}

const text = (value: unknown): value is string => typeof value === "string";

function isTimestamp(value: unknown): value is string {
  // D3 Create and detail JSON specifies UTC ISO 8601.
  return isUtcTimestamp(value) && value.slice(0, 4) !== "0000";
}

function hasJobMetadata(value: Record<string, unknown>) {
  return isStoredText(value.name, 200) && isStoredText(value.location, 500) &&
    isBusinessDate(value.startDate) && isBusinessDate(value.endDate) && value.endDate >= value.startDate;
}

function hasJobIdentity(value: Record<string, unknown>) {
  return text(value.jobCode) && jobCodePattern.test(value.jobCode) && isJobStatus(value.status);
}

function hasAgendaValues(value: Record<string, unknown>) {
  const client = value.client as Record<"id" | "name", unknown>;
  return isInt32(value.id) && hasJobIdentity(value) && hasJobMetadata(value) &&
    isInt32(client.id) && isStoredText(client.name, 200);
}

function hasDetailValues(value: Record<string, unknown>) {
  return value.budget === null && isInt32(value.version) &&
    (value.description === null || isStoredText(value.description, 500)) &&
    isTimestamp(value.createdAt) && isTimestamp(value.updatedAt) &&
    utcInstant(value.updatedAt) >= utcInstant(value.createdAt) &&
    (value.closedAt === null || (value.status === "finalizada" && isTimestamp(value.closedAt) &&
      utcInstant(value.closedAt) >= utcInstant(value.updatedAt)));
}

// D3 versions protect job-owned data and linked IDs. Joined labels and activity can change independently.
export function captureJobSnapshot(input: unknown, id: number) {
  const values = captureFields(input, [...detailFields, "supervisor", "technicians"], { extra: "ignore" });
  const client = captureFields(values.client, ["id"], { extra: "ignore" });
  const supervisorId = captureAssignmentId(values.supervisor, "supervisor");
  const technicianIds = captureArray(values.technicians, 100, item => captureAssignmentId(item, "technician"));
  if (values.id !== id || !hasJobIdentity(values) || !hasJobMetadata(values) ||
      !hasDetailValues(values) || !isInt32(client.id) ||
      technicianIds.includes(supervisorId) || new Set(technicianIds).size !== technicianIds.length) {
    throw new Error("Invalid job snapshot");
  }

  const current = values as unknown as Omit<AgendaItem, "client"> & {
    version: number; budget: null; description: string | null; closedAt: string | null;
    createdAt: string; updatedAt: string;
  };
  const { version, jobCode, status, closedAt, budget, createdAt, updatedAt, name, description, location, startDate, endDate } = current;
  return {
    version, jobCode, status, closedAt, budget, createdAt, updatedAt, supervisorId, technicianIds,
    metadata: { name, description, location, startDate, endDate, clientId: client.id },
  };
}

function captureAssignmentId(input: unknown, role: AssignmentRole) {
  const assignment = captureFields(input, ["id", "role"], { extra: "ignore" });
  if (!isInt32(assignment.id) || assignment.role !== role) throw new Error("Invalid stored assignment");
  return assignment.id;
}

function hasAccountIdentity(value: Record<string, unknown>): value is AccountIdentity & Record<string, unknown> {
  return isInt32(value.id) && text(value.displayName) && value.displayName.trim().length > 0;
}

function captureAssignment(input: unknown, role: AssignmentRole) {
  const assignment = captureFields(input, ["id", "displayName", "role", "isActive"]);
  if (!hasAccountIdentity(assignment) ||
      assignment.role !== role || typeof assignment.isActive !== "boolean") throw new Error("Invalid job assignment");
  return assignment;
}

function isOperationalRole(role: JobReadRole) {
  switch (role) {
    case "finance":
    case "reader":
      return false;
    case "management":
    case "supervisor":
    case "technician":
      return true;
    default:
      throw new Error("Invalid jobs read role");
  }
}

export function decodeAgendaItem(input: unknown, status: JobStatus): AgendaItem {
  const body = captureJob(input, agendaFields);
  if (!hasAgendaValues(body) || body.status !== status) throw new Error("Invalid agenda item");
  return body as AgendaItem;
}

function decodeJobSummary<R extends JobReadRole>(input: unknown, hasSupervisor: boolean, status: JobStatus): JobSummary<R> {
  const fields = hasSupervisor ? [...summaryFields, "supervisor"] : summaryFields;
  const body = captureJob(input, fields, true);
  if (!hasAgendaValues(body) || body.status !== status || body.budget !== null || !isInt32(body.version)) {
    throw new Error("Invalid job summary");
  }
  if (hasSupervisor) {
    const supervisor = captureFields(body.supervisor, ["id", "displayName"]);
    if (!hasAccountIdentity(supervisor)) throw new Error("Invalid job summary supervisor");
    body.supervisor = supervisor;
  }
  return body as JobSummary<R>;
}

export function decodeJobDetail<R extends JobReadRole>(input: unknown, role: R, id?: JobId, status?: JobStatus): JobDetail<R> {
  const operational = isOperationalRole(role);
  const fields = operational ? [...detailFields, "supervisor", "technicians"] : detailFields;
  const body = captureJob(input, fields, true);
  if (!hasAgendaValues(body) || (id !== undefined && body.id !== id) ||
      (status !== undefined && body.status !== status) || !hasDetailValues(body)) {
    throw new Error("Invalid job detail");
  }
  if (operational) {
    const supervisor = captureAssignment(body.supervisor, "supervisor");
    let previousId = 0;
    const technicians = captureArray(body.technicians, 100, input => {
      const technician = captureAssignment(input, "technician");
      if (technician.id === supervisor.id || technician.id <= previousId) throw new Error("Invalid job technician");
      previousId = technician.id;
      return technician;
    });
    // D3 Actor scope requires a current assignment for an active requester.
    if ((role === "supervisor" && !supervisor.isActive) ||
        (role === "technician" && !technicians.some(technician => technician.isActive))) {
      throw new Error("Job detail cannot include the requesting account");
    }
    body.supervisor = supervisor;
    body.technicians = technicians;
  }
  return body as JobDetail<R>;
}

export function decodeAssignablePage<R extends AssignmentRole>(body: unknown, pagination: Pagination, role: R) {
  const page = decodePageProjection(body, pagination, maxInt32, input => {
    const item = captureFields(input, ["id", "displayName", "role"]);
    if (!hasAccountIdentity(item) || item.role !== role) throw new Error("Invalid assignable account");
    return item as AssignableAccount<R>;
  });
  checkNameOrder(page.items, item => item.displayName);
  return page;
}

export function decodeRegisterPage<R extends JobReadRole>(
  body: unknown, pagination: Pagination, filters: JobFilters, role: R,
) {
  const hasSupervisor = isOperationalRole(role) && role !== "technician";
  if (role !== "management" && (filters.supervisorId !== undefined || filters.technicianId !== undefined)) {
    throw new Error("Invalid assignment filters for register role");
  }
  // The database determines which names match q under its collation.
  return decodeScheduledPage(body, pagination, { ...filters, singleSupervisor: role === "supervisor" },
    item => decodeJobSummary<R>(item, hasSupervisor, filters.status));
}

export function decodeScheduledPage<T extends AgendaItem & { supervisor?: AccountIdentity }>(
  body: unknown, pagination: Pagination, filters: DateFilters & { clientId?: number; supervisorId?: number; technicianId?: number; singleSupervisor?: boolean },
  decodeItem: (item: unknown) => T,
): JobPage<T> {
  const page = decodePageProjection(body, pagination, maxInt32, decodeItem);
  const { from, to, clientId, supervisorId, technicianId, singleSupervisor } = filters;
  if (supervisorId !== undefined && supervisorId === technicianId && page.total !== 0) {
    throw new Error("Job assignments cannot match both filters");
  }
  const clients = new Map<number, string>();
  const supervisors = new Map<number, string>();
  const actorId = singleSupervisor ? page.items[0]?.supervisor?.id : undefined;
  const codes = new Set<string>();
  let previous: AgendaItem | undefined;
  for (const item of page.items) {
    // D3 orders a single status by start date, then ID, and exposes these filter values in the projection.
    if (codes.has(item.jobCode) ||
        (from !== undefined && item.endDate < from) || (to !== undefined && item.startDate > to) ||
        (clientId !== undefined && item.client.id !== clientId) ||
        (supervisorId !== undefined && item.supervisor?.id !== supervisorId) ||
        (technicianId !== undefined && item.supervisor?.id === technicianId) ||
        (previous && (previous.startDate > item.startDate ||
          (previous.startDate === item.startDate && previous.id >= item.id)))) {
      throw new Error("Invalid filtered job page");
    }
    checkIdentity(clients, item.client.id, item.client.name);
    if (item.supervisor) {
      if (actorId !== undefined && item.supervisor.id !== actorId) throw new Error("Inconsistent supervisor scope");
      checkIdentity(supervisors, item.supervisor.id, item.supervisor.displayName);
    }
    codes.add(item.jobCode);
    previous = item;
  }
  return page;
}


// D3 reads the entire page from one snapshot of the joined identities.
function checkIdentity(names: Map<number, string>, id: number, name: string) {
  const previous = names.get(id);
  if (previous !== undefined && previous !== name) throw new Error("Inconsistent joined identity");
  names.set(id, name);
}
