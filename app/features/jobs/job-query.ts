import { captureInput } from "../../lib/http/response-data";
import type { AgendaFilters, AssignableAccountFilters, DateFilters, JobFilters, JobStatus } from "./job";
import { isBusinessDate, isInt32, isRecord, validateSearch, validationResult, type ValidationIssues } from "./job-validation";

export const jobPageSize = 20;
export const defaultAgendaFilters = { status: "en_proceso" } as const satisfies AgendaFilters;
export const isJobStatus = (value: unknown): value is JobStatus => value === "en_proceso" || value === "finalizada";

export function pageOffset(page: number, limit = jobPageSize): number | undefined {
  if (!Number.isSafeInteger(page) || page < 1 || !isInt32(limit) || limit > 100) return undefined;
  const offset = (page - 1) * limit;
  if (isInt32(offset, 0)) return offset;
}

export function parseJobId(value: string | undefined): number | undefined {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value)) return undefined;
  const id = Number(value);
  if (isInt32(id)) return id;
}

const santiagoCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Santiago", calendar: "gregory", numberingSystem: "latn",
  era: "short", year: "numeric", month: "2-digit", day: "2-digit",
});

export function santiagoToday(now = new Date()): string {
  const parts = santiagoCalendar.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)!.value;
  const year = part("year").padStart(4, "0");
  if (part("era") !== "AD" || year.length !== 4) throw new RangeError("Santiago date outside supported years");
  return `${year}-${part("month")}-${part("day")}`;
}

export function todayDateFilters(now?: Date): Required<DateFilters> {
  const today = santiagoToday(now);
  return { from: today, to: today };
}

type QueryKind = "jobs" | "agenda" | "accounts";
type FiltersByKind = { jobs: JobFilters; agenda: AgendaFilters; accounts: AssignableAccountFilters };
const dateFields = ["from", "to"] as const;
const keys = {
  jobs: ["status", "q", "clientId", "supervisorId", "technicianId", ...dateFields],
  agenda: ["status", "accountId", ...dateFields],
  accounts: ["role", "q"],
};
const integerFields = new Set(["limit", "offset", "page", "clientId", "supervisorId", "technicianId", "accountId"]);

function normalizeFilters(kind: QueryKind, input: unknown) {
  const errors: ValidationIssues = {};
  const filters: Record<string, string | number> = {};
  const allowed = [...keys[kind], "limit", "offset"];
  if (!isRecord(input)) return { filters, errors: { query: "INVALID_TYPE" } satisfies ValidationIssues };
  const raw = captureInput(input, allowed);
  if (!raw) return { filters, errors: { query: "UNEXPECTED_PARAMETER" } satisfies ValidationIssues };
  for (const key of allowed) {
    const field = `query.${key}`;
    const value = raw[key];
    if (value === undefined) {
      if ((kind === "agenda" && key === "status") || key === "role") errors[field] = "REQUIRED";
      continue;
    }
    if (integerFields.has(key)) {
      if (isInt32(value, key === "offset" ? 0 : 1) && (key !== "limit" || value <= 100)) filters[key] = value;
      else errors[field] = typeof value === "number" ? "OUT_OF_RANGE" : "INVALID_TYPE";
    } else if (key === "q") {
      const search = validateSearch(value);
      if (search.errors) Object.assign(errors, search.errors);
      else filters[key] = search.value;
    } else if (typeof value !== "string") errors[field] = "INVALID_TYPE";
    else if (key === "status" ? isJobStatus(value) :
      key === "role" ? value === "supervisor" || value === "technician" : isBusinessDate(value)) filters[key] = value;
    else errors[field] = "INVALID_FORMAT";
  }
  if (typeof filters.from === "string" && typeof filters.to === "string" && filters.to < filters.from) {
    errors["query.to"] = "OUT_OF_RANGE";
  }
  return { filters, errors };
}

export function serializeJobQuery<K extends QueryKind>(kind: K, input: FiltersByKind[K]) {
  const { filters, errors } = normalizeFilters(kind, input);
  const limit = Number(filters.limit ?? jobPageSize);
  const offset = Number(filters.offset ?? 0);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, limit, offset })) params.set(key, String(value));
  return validationResult({ params, limit, offset, filters: filters as FiltersByKind[K] }, errors);
}

// A numbered URL page is local to the frontend. The D3 Job list and filters section defines limit/offset on the wire.
function parseFilters<K extends "jobs" | "agenda">(kind: K, params: URLSearchParams) {
  const errors: ValidationIssues = {};
  const raw: Record<string, unknown> = kind === "agenda" ? { ...defaultAgendaFilters } : {};
  let page: number | undefined;
  const allowed = [...keys[kind], "limit", "offset", "page"];
  for (const key of new Set(params.keys())) {
    const field = `query.${key}`;
    const values = params.getAll(key);
    if (!allowed.includes(key)) errors.query = "UNEXPECTED_PARAMETER";
    else if (values.length !== 1) errors[field] = "INVALID_TYPE";
    else if (!integerFields.has(key)) raw[key] = values[0];
    else if (!/^[0-9]+$/.test(values[0])) errors[field] = "INVALID_FORMAT";
    else if (key === "page") page = Number(values[0]);
    else raw[key] = Number(values[0]);
  }
  const normalized = normalizeFilters(kind, raw);
  Object.assign(errors, normalized.errors);
  const { filters } = normalized;
  if (page !== undefined) {
    if (params.has("offset")) errors.query = "UNEXPECTED_PARAMETER";
    else {
      const offset = pageOffset(page, Number(filters.limit ?? jobPageSize));
      if (offset === undefined) errors["query.page"] = "OUT_OF_RANGE";
      else filters.offset = offset;
    }
  }
  return validationResult({ limit: jobPageSize, offset: 0, ...filters } as FiltersByKind[K], errors);
}

export const parseJobFilters = (params: URLSearchParams) => parseFilters("jobs", params);
export const parseAgendaFilters = (params: URLSearchParams) => parseFilters("agenda", params);
