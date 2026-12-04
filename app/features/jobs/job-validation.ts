import { captureInput } from "../../lib/http/response-data";
import type { CreateJobInput, ReplaceJobAssignmentsInput, UpdateJobInput } from "./job";

export const maxInt32 = 2_147_483_647;
export const jobCodePattern = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const isInt32 = (value: unknown, min = 1): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= maxInt32;

export type ValidationCode = "REQUIRED" | "INVALID_TYPE" | "INVALID_FORMAT" | "OUT_OF_RANGE" | "DUPLICATE" | "UNEXPECTED_PARAMETER";
export type ValidationIssues = Record<string, ValidationCode>;
export type ValidationResult<T> = { value: T; errors?: never } | { value?: never; errors: ValidationIssues };

export function validationResult<T>(value: T, errors: ValidationIssues): ValidationResult<T> {
  return Object.keys(errors).length ? { errors } : { value };
}

export function isBusinessDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function validateSearch(raw: unknown): ValidationResult<string> {
  const errors: ValidationIssues = {};
  const value = trimmedText(raw, "query.q", 100, errors);
  return validationResult(value ?? "", errors);
}

function trimmedText(raw: unknown, field: string, max: number, errors: ValidationIssues, nullable = false): string | null {
  if (raw === undefined || (raw === null && (nullable || field === "name" || field === "location"))) {
    if (!nullable) errors[field] = "REQUIRED";
    return null;
  }
  if (typeof raw !== "string") {
    errors[field] = "INVALID_TYPE";
    return null;
  }
  // D3 Validation and safe errors applies control and length checks to normalized text.
  const value = raw.trim();
  if (!value && !nullable) errors[field] = "REQUIRED";
  else if (/\p{Cc}/u.test(value)) errors[field] = "INVALID_FORMAT";
  else if ([...value].length > max) errors[field] = "OUT_OF_RANGE";
  return value || null;
}

function body(input: unknown, allowed: readonly string[], errors: ValidationIssues) {
  if (!isRecord(input)) {
    errors.body = input === undefined ? "REQUIRED" : "INVALID_TYPE";
    return {};
  }
  const fields = captureInput(input, allowed);
  if (!fields) errors.body = "UNEXPECTED_PARAMETER";
  return fields ?? {};
}

function id(raw: unknown, field: string, errors: ValidationIssues): number {
  if (isInt32(raw)) return raw;
  errors[field] = raw === undefined ? "REQUIRED" : typeof raw === "number" ? "OUT_OF_RANGE" : "INVALID_TYPE";
  return 0;
}

function date(raw: unknown, field: string, errors: ValidationIssues): string {
  if (isBusinessDate(raw)) return raw;
  errors[field] = raw === undefined ? "REQUIRED" : typeof raw === "string" ? "INVALID_FORMAT" : "INVALID_TYPE";
  return "";
}

function technicians(raw: unknown, supervisorId: number, errors: ValidationIssues): number[] {
  if (!Array.isArray(raw)) {
    errors.technicianIds = raw === undefined ? "REQUIRED" : "INVALID_TYPE";
    return [];
  }
  const length: unknown = raw.length;
  if (!isInt32(length, 0) || length > 100) {
    errors.technicianIds = "OUT_OF_RANGE";
    return [];
  }
  const seen = new Set<number>();
  return Array.from({ length }, (_, index) => {
    const field = `technicianIds.${index}`;
    const accountId = id(Object.hasOwn(raw, index) ? raw[index] : undefined, field, errors);
    if (seen.has(accountId)) errors[field] = "DUPLICATE";
    else if (accountId === supervisorId && accountId > 0) errors[field] = "OUT_OF_RANGE";
    if (accountId > 0) seen.add(accountId);
    return accountId;
  });
}

export const metadataFields = ["name", "description", "location", "clientId", "startDate", "endDate"] as const;
type JobDates = Pick<CreateJobInput, "startDate" | "endDate">;

function checkDates({ startDate, endDate }: JobDates, errors: ValidationIssues) {
  if (startDate && endDate && endDate < startDate) errors.endDate = "OUT_OF_RANGE";
}

export function validateCreateJob(input: unknown): ValidationResult<CreateJobInput> {
  const errors: ValidationIssues = {};
  const raw = body(input, [...metadataFields, "jobCode", "supervisorId", "technicianIds"], errors);
  if (errors.body === "UNEXPECTED_PARAMETER") return { errors };
  const jobCode = trimmedText(raw.jobCode, "jobCode", Infinity, errors) ?? "";
  if (!errors.jobCode && !jobCodePattern.test(jobCode)) errors.jobCode = "INVALID_FORMAT";
  const supervisorId = id(raw.supervisorId, "supervisorId", errors);
  // D3 Concurrency and idempotency distinguishes omitted fields from explicit defaults.
  const value: CreateJobInput = {
    jobCode, supervisorId,
    name: trimmedText(raw.name, "name", 200, errors) ?? "",
    location: trimmedText(raw.location, "location", 500, errors) ?? "",
    clientId: id(raw.clientId, "clientId", errors),
    startDate: date(raw.startDate, "startDate", errors),
    endDate: date(raw.endDate, "endDate", errors),
  };
  if (raw.description !== undefined) value.description = trimmedText(raw.description, "description", 500, errors, true);
  if (raw.technicianIds !== undefined) value.technicianIds = technicians(raw.technicianIds, supervisorId, errors);
  checkDates(value, errors);
  return validationResult(value, errors);
}

export function validateUpdateJob(input: unknown, currentDates?: JobDates): ValidationResult<UpdateJobInput> {
  const errors: ValidationIssues = {};
  const raw = body(input, ["version", ...metadataFields], errors);
  if (errors.body === "UNEXPECTED_PARAMETER") return { errors };
  const value: UpdateJobInput = { version: id(raw.version, "version", errors) };
  for (const field of ["name", "location"] as const) {
    if (raw[field] !== undefined) value[field] = trimmedText(raw[field], field, field === "name" ? 200 : 500, errors) ?? "";
  }
  if (raw.description !== undefined) value.description = trimmedText(raw.description, "description", 500, errors, true);
  if (raw.clientId !== undefined) value.clientId = id(raw.clientId, "clientId", errors);
  for (const field of ["startDate", "endDate"] as const) {
    if (raw[field] !== undefined) value[field] = date(raw[field], field, errors);
  }
  if (!errors.body && Object.keys(value).length === 1) errors.body = "REQUIRED";
  // D3 PATCH, assignments and versions validates the interval after merging with stored dates.
  if (value.startDate !== undefined || value.endDate !== undefined) {
    const merged = {
      startDate: value.startDate ?? date(currentDates?.startDate, "startDate", errors),
      endDate: value.endDate ?? date(currentDates?.endDate, "endDate", errors),
    };
    checkDates(merged, errors);
  }
  return validationResult(value, errors);
}

export function validateJobAssignments(input: unknown): ValidationResult<ReplaceJobAssignmentsInput> {
  const errors: ValidationIssues = {};
  const raw = body(input, ["version", "supervisorId", "technicianIds"], errors);
  if (errors.body === "UNEXPECTED_PARAMETER") return { errors };
  const supervisorId = id(raw.supervisorId, "supervisorId", errors);
  return validationResult({
    version: id(raw.version, "version", errors), supervisorId,
    technicianIds: technicians(raw.technicianIds, supervisorId, errors),
  }, errors);
}

export function normalizeIdempotencyKey(value: unknown): ValidationResult<string> {
  // D3 Validation and safe errors specifies a UUID without restricting the version.
  if (typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    return { value: value.toLowerCase() };
  }
  return { errors: { "Idempotency-Key": value === undefined || value === "" ? "REQUIRED" : "INVALID_FORMAT" } };
}
