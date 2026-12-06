import { z } from "zod";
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

export function invalid(field: string, code: IssueCode): never {
  throw new MockHttpError(400, { code: "VALIDATION_FAILED", details: [{ field, code }] });
}

// Mirror jobs-input.ts, including check order and Zod's continuable checks.
const withoutControls = (value: string) => [...value].every(character => {
  const code = character.charCodeAt(0);
  return code >= 32 && code !== 127;
});
const text = (max: number) => z.string().refine(withoutControls, "INVALID_FORMAT")
  .trim().min(1, "REQUIRED").max(max, "OUT_OF_RANGE");
const id = z.number().int().min(1, "OUT_OF_RANGE").max(maxId, "OUT_OF_RANGE");
const civilDate = z.string().refine(day => {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const instant = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(instant.getTime()) && instant.toISOString().slice(0, 10) === day;
}, "INVALID_FORMAT");
const description = z.string().refine(withoutControls, "INVALID_FORMAT").trim().max(500, "OUT_OF_RANGE")
  .transform(value => value || null).nullable();
const metadata = { name: text(200), description, location: text(500), clientId: id, startDate: civilDate, endDate: civilDate };
const team = {
  supervisorId: id,
  technicianIds: z.array(id).max(100, "OUT_OF_RANGE").superRefine((values, ctx) => {
    const seen = new Set<number>();
    values.forEach((value, index) => {
      if (seen.has(value)) ctx.addIssue({ code: "custom", path: [index], message: "DUPLICATE" });
      seen.add(value);
    });
  }),
};
const createSchema = z.strictObject({
  ...metadata, description: description.optional().default(null),
  jobCode: text(40).regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/, "INVALID_FORMAT"),
  ...team, technicianIds: team.technicianIds.optional().default([]),
});
const patchSchema = z.strictObject({ ...metadata }).partial().extend({ version: id })
  .refine(value => Object.keys(value).some(key => key !== "version"), "REQUIRED");
const assignmentSchema = z.strictObject({ version: id, ...team });
const keySchema = z.uuid().toLowerCase();

function issueCode(issue: z.core.$ZodIssue, value: unknown): IssueCode {
  if (issue.code === "unrecognized_keys") return "UNEXPECTED_PARAMETER";
  if (value === undefined) return "REQUIRED";
  if (issue.code === "invalid_value" && typeof value !== "string") return "INVALID_TYPE";
  if (issue.code === "invalid_type") {
    const field = String(issue.path[0]);
    if (value === null && (field === "name" || field === "location")) return "REQUIRED";
    if (typeof value === "number") return "OUT_OF_RANGE";
    return "INVALID_TYPE";
  }
  if (issue.message === "REQUIRED" || issue.message === "OUT_OF_RANGE" || issue.message === "DUPLICATE") return issue.message;
  if (issue.code === "too_big" || issue.code === "too_small") return "OUT_OF_RANGE";
  return "INVALID_FORMAT";
}

function parse<T>(schema: z.ZodType<T>, input: unknown, root = "body"): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const details = parsed.error.issues.map(issue => {
    // An issue's parent path exists in the original input, even if its leaf is missing.
    const value = issue.path.reduce<unknown>((parent, key) => Reflect.get(parent as object, key), input);
    const path = issue.path.join(".");
    const field = path ? (root === "query" ? `query.${path}` : path) : root;
    return { field, code: issueCode(issue, value) };
  });
  throw new MockHttpError(400, { code: "VALIDATION_FAILED", details });
}

export const createInput = (body: unknown): CreateJobInput => parse(createSchema, body);
export const patchInput = (body: unknown): UpdateJobInput => parse(patchSchema, body);
export const assignmentInput = (body: unknown): ReplaceJobAssignmentsInput => parse(assignmentSchema, body);
export const createKey = (raw: string | null) => parse(keySchema, raw ?? undefined, "Idempotency-Key");

const queryInt = (min: number, max = maxId) => z.string().regex(/^\d+$/, "INVALID_FORMAT")
  .refine(value => Number(value) >= min && Number(value) <= max, "OUT_OF_RANGE").transform(Number);
const page = { limit: queryInt(1, 100).optional().default(20), offset: queryInt(0).optional().default(0) };
const interval = { from: civilDate.optional(), to: civilDate.optional() };
const status = z.enum(["en_proceso", "finalizada"]);
const jobsSchema = z.strictObject({
  ...page, ...interval, status: status.optional(), clientId: queryInt(1).optional(), q: text(100).optional(),
  supervisorId: queryInt(1).optional(), technicianId: queryInt(1).optional(),
});
const agendaSchema = z.strictObject({ ...page, ...interval, status, accountId: queryInt(1).optional() });
const accountsSchema = z.strictObject({ ...page, role: z.enum(["supervisor", "technician"]), q: text(100).optional() });

function queryInput<T>(schema: z.ZodType<T>, params: URLSearchParams) {
  const raw = Object.fromEntries([...new Set(params.keys())].map(key => {
    const values = params.getAll(key);
    return [key, values.length === 1 ? values[0] : values];
  }));
  return parse(schema, raw, "query");
}

function scheduleQuery<T extends { from?: string; to?: string }>(schema: z.ZodType<T>, params: URLSearchParams) {
  const filters = queryInput(schema, params);
  const { from, to } = filters;
  // The service checks this only after the complete query has passed structural validation.
  if (from && to && to < from) invalid("query.to", "OUT_OF_RANGE");
  return filters;
}

export const listQuery = (params: URLSearchParams): JobFilters => scheduleQuery(jobsSchema, params);
export const agendaQuery = (params: URLSearchParams): AgendaFilters => scheduleQuery(agendaSchema, params);
export const accountsQuery = (params: URLSearchParams): AssignableAccountFilters => queryInput(accountsSchema, params);
