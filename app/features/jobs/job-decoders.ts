import { captureArray, captureFields, checkNameOrder, decodePageProjection, isStoredText, isUtcTimestamp } from "../../lib/http/response-data";
import type {
  AccountIdentity, AgendaItem, AssignableAccount, AssignmentRole, DateFilters, JobDetail, JobFilters, JobId,
  JobPage, JobReadRole, JobStatus, JobSummary, Pagination,
} from "./job";
import { isJobStatus } from "./job-query";
import { isBusinessDate, isInt32, jobCodePattern, maxInt32 } from "./job-validation";

const agendaFields = ["id", "jobCode", "name", "location", "client", "startDate", "endDate", "status"];
const summaryFields = [...agendaFields, "version"];
const detailOnlyFields = ["description", "closedAt"];
const timestampFields = ["createdAt", "updatedAt"];
const detailFields = [...summaryFields, ...detailOnlyFields, ...timestampFields];
const teamFields = ["supervisor", "technicians"];
const supervisorIdFields = ["supervisorId", "supervisorIds", "supervisorAccountId", "supervisorAccountIds"];
const technicianIdFields = ["technicianId", "technicianIds", "technicianAccountId", "technicianAccountIds"];
const teamIdFields = ["accountId", "accountIds", "assignmentId", "assignmentIds", "assigneeId", "assigneeIds"];
const noTechnicianFields = ["technicians", ...technicianIdFields, ...teamIdFields];
const noTeamFields = ["supervisor", ...supervisorIdFields, ...noTechnicianFields];
const privateIdentityFields = ["username", "email", "phone", "password", "passwordHash", "assignmentHistory"];
const privateJobFields = [
  ...privateIdentityFields,
  // Historical assignment deltas belong to the audit event, not the current team.
  "supervisorIdBefore", "supervisorIdAfter", "addedTechnicianIds", "removedTechnicianIds",
  // D12 owns closure evidence and costing. D3's nullable closedAt and opaque budget are separate.
  "closedBy", "closure", "snapshot", "closureSnapshot", "sheetFacts",
  "costs", "currency", "materials", "labor", "realCost", "estimatedMargin", "collected",
];

function captureProjection(input: unknown, fields: readonly string[], forbidden: readonly string[], optional?: readonly string[]) {
  const captured = captureFields(input, fields, { extra: "ignore", optional });
  // An additive field can be discarded, but a known field outside this role's projection is a contract violation.
  if (forbidden.some(field => Object.hasOwn(input as object, field))) throw new Error("Forbidden job projection field");
  return captured;
}

function captureJob(input: unknown, fields: readonly string[], forbidden: readonly string[], optional: readonly string[]) {
  const captured = captureProjection(input, fields, [...privateJobFields, ...forbidden], [...optional, "clientId"]);
  // D3 does not consume the opaque budget placeholder. The documented budgetId still has a known type.
  if (Object.hasOwn(captured, "budgetId") && captured.budgetId !== null && !isInt32(captured.budgetId)) {
    throw new Error("Invalid job budget ID");
  }
  delete captured.budgetId;
  const client = captureProjection(captured.client, ["id", "name"],
    [...privateIdentityFields, "contact", "representative"]);
  if (Object.hasOwn(captured, "clientId") && (!isInt32(captured.clientId) || captured.clientId !== client.id)) {
    throw new Error("Invalid job client ID");
  }
  delete captured.clientId;
  captured.client = client;
  return captured;
}

const text = (value: unknown): value is string => typeof value === "string";

function isTimestamp(value: unknown): value is string {
  // D3 Create and detail JSON specifies UTC ISO 8601.
  return isUtcTimestamp(value) && value.slice(0, 4) !== "0000";
}

function discardOptionalMetadata(body: Record<string, unknown>, fields: readonly string[]) {
  for (const field of fields) {
    if (!Object.hasOwn(body, field)) continue;
    if (!(field === "version" ? isInt32(body[field]) : isTimestamp(body[field]))) {
      throw new Error("Invalid optional job metadata");
    }
    delete body[field];
  }
}

function discardAssignmentIds(body: Record<string, unknown>, fields: readonly string[], expectedIds: readonly number[]) {
  for (const field of fields) {
    if (!Object.hasOwn(body, field)) continue;
    const value = body[field];
    // Plural aliases must contain each visible ID exactly once, in any order.
    const ids = field.endsWith("Ids") ? value : [value];
    if (!Array.isArray(ids) || ids.length !== expectedIds.length) throw new Error("Invalid job assignment IDs");
    const actualIds = new Set(ids);
    if (actualIds.size !== ids.length || !expectedIds.every(id => actualIds.has(id))) {
      throw new Error("Contradictory job assignment IDs");
    }
    delete body[field];
  }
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
  return isInt32(value.version) &&
    (value.description === null || isStoredText(value.description, 500)) &&
    isTimestamp(value.createdAt) && isTimestamp(value.updatedAt) &&
    (value.closedAt === null || (value.status === "finalizada" && isTimestamp(value.closedAt)));
}

// D3 versions protect job-owned data and linked IDs. Joined labels and activity can change independently.
export function captureJobSnapshot(input: unknown, id: number) {
  const values = captureFields(input, [...detailFields, ...teamFields], { extra: "ignore" });
  const client = captureFields(values.client, ["id"], { extra: "ignore" });
  const supervisorId = captureAssignmentId(values.supervisor, "supervisor");
  const technicianIds = captureArray(values.technicians, 100, item => captureAssignmentId(item, "technician"));
  if (values.id !== id || !hasJobIdentity(values) || !hasJobMetadata(values) ||
      !hasDetailValues(values) || !isInt32(client.id) ||
      technicianIds.includes(supervisorId) || new Set(technicianIds).size !== technicianIds.length) {
    throw new Error("Invalid job snapshot");
  }

  const current = values as unknown as Omit<AgendaItem, "client"> & {
    version: number; description: string | null; closedAt: string | null;
    createdAt: string; updatedAt: string;
  };
  const { version, jobCode, status, closedAt, createdAt, updatedAt, name, description, location, startDate, endDate } = current;
  return {
    version, jobCode, status, closedAt, createdAt, updatedAt, supervisorId, technicianIds,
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

function captureCurrentAssignment(input: unknown, fields: readonly string[], forbidden: readonly string[]) {
  const assignment = captureProjection(input, fields, forbidden, ["unassignedAt"]);
  if (Object.hasOwn(assignment, "unassignedAt") && assignment.unassignedAt !== null) {
    throw new Error("Job assignment is no longer current");
  }
  delete assignment.unassignedAt;
  return assignment;
}

function captureAssignment(input: unknown, role: AssignmentRole) {
  const assignment = captureCurrentAssignment(input, ["id", "displayName", "role", "isActive"], privateIdentityFields);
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
  const metadata = [...timestampFields, "version"];
  const body = captureJob(input, agendaFields, [...detailOnlyFields, ...noTeamFields, "budget", "budgetId"], metadata);
  if (!hasAgendaValues(body) || body.status !== status) throw new Error("Invalid agenda item");
  discardOptionalMetadata(body, metadata);
  return body as AgendaItem;
}

function decodeJobSummary<R extends JobReadRole>(input: unknown, hasSupervisor: boolean, status: JobStatus | undefined): JobSummary<R> {
  const fields = hasSupervisor ? [...summaryFields, "supervisor"] : summaryFields;
  const forbidden = hasSupervisor ? noTechnicianFields : noTeamFields;
  const optional = ["budgetId", ...timestampFields, ...(hasSupervisor ? supervisorIdFields : [])];
  const body = captureJob(input, fields, [...detailOnlyFields, ...forbidden], optional);
  if (!hasAgendaValues(body) || (status !== undefined && body.status !== status) || !isInt32(body.version)) {
    throw new Error("Invalid job summary");
  }
  discardOptionalMetadata(body, timestampFields);
  if (hasSupervisor) {
    const supervisor = captureCurrentAssignment(body.supervisor, ["id", "displayName"], [...privateIdentityFields, "role", "isActive"]);
    if (!hasAccountIdentity(supervisor)) throw new Error("Invalid job summary supervisor");
    discardAssignmentIds(body, supervisorIdFields, [supervisor.id]);
    body.supervisor = supervisor;
  }
  return body as JobSummary<R>;
}

export function decodeJobDetail<R extends JobReadRole>(input: unknown, role: R, id?: JobId, status?: JobStatus): JobDetail<R> {
  const operational = isOperationalRole(role);
  const fields = operational ? [...detailFields, ...teamFields] : detailFields;
  const optional = ["budgetId", ...(operational ? [...supervisorIdFields, ...technicianIdFields] : [])];
  const body = captureJob(input, fields, operational ? [] : noTeamFields, optional);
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
    discardAssignmentIds(body, supervisorIdFields, [supervisor.id]);
    discardAssignmentIds(body, technicianIdFields, technicians.map(technician => technician.id));
    body.supervisor = supervisor;
    body.technicians = technicians;
  }
  return body as JobDetail<R>;
}

export function decodeAssignablePage<R extends AssignmentRole>(body: unknown, pagination: Pagination, role: R) {
  const page = decodePageProjection(body, pagination, maxInt32, input => {
    const item = captureProjection(input, ["id", "displayName", "role"], privateIdentityFields, ["isActive"]);
    if (!hasAccountIdentity(item) || item.role !== role) throw new Error("Invalid assignable account");
    if (Object.hasOwn(item, "isActive") && item.isActive !== true) throw new Error("Invalid assignable account activity");
    delete item.isActive;
    return item as AssignableAccount<R>;
  }, true);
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
  const page = decodePageProjection(body, pagination, maxInt32, decodeItem, true);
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
    // D3 exposes these filter values in the projection.
    if (codes.has(item.jobCode) ||
        (from !== undefined && item.endDate < from) || (to !== undefined && item.startDate > to) ||
        (clientId !== undefined && item.client.id !== clientId) ||
        (supervisorId !== undefined && item.supervisor?.id !== supervisorId) ||
        (technicianId !== undefined && item.supervisor?.id === technicianId) ||
        (previous && !isScheduledBefore(previous, item))) {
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

function isScheduledBefore(previous: AgendaItem, item: AgendaItem) {
  // The explicit status bucket takes priority over the date and ID, even across older finished jobs.
  if (previous.status !== item.status) return previous.status === "en_proceso";
  return previous.startDate < item.startDate || (previous.startDate === item.startDate && previous.id < item.id);
}

// D3 reads the entire page from one snapshot of the joined identities.
function checkIdentity(names: Map<number, string>, id: number, name: string) {
  const previous = names.get(id);
  if (previous !== undefined && previous !== name) throw new Error("Inconsistent joined identity");
  names.set(id, name);
}
