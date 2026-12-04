import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import type { CreateJobInput, JobReadRole, JobsApi, JobStatus, OperationalJobDetail, ReplaceJobAssignmentsInput, UpdateJobInput } from "./job";
import { decodeAgendaItem, decodeAssignableAccount, decodeJobDetail, decodeJobPage, decodeJobSummary } from "./job-decoders";
import { JobFailure, jobValidationFailure, translateJobError, type JobEndpoint, type JobOperation } from "./job-errors";
import { jobPageSize, serializeJobQuery } from "./job-query";
import {
  isInt32, metadataFields, normalizeIdempotencyKey, validateCreateJob, validateJobAssignments, validateUpdateJob, type ValidationResult,
} from "./job-validation";

type Options = { fetcher?: typeof fetch; timeoutMs?: number };
type JobPayload = CreateJobInput | UpdateJobInput | ReplaceJobAssignmentsInput;

function matchesMetadata(job: OperationalJobDetail, payload: Omit<UpdateJobInput, "version">) {
  return (payload.name === undefined || job.name === payload.name) &&
    (payload.description === undefined || job.description === payload.description) &&
    (payload.location === undefined || job.location === payload.location) &&
    (payload.clientId === undefined || job.client.id === payload.clientId) &&
    (payload.startDate === undefined || job.startDate === payload.startDate) &&
    (payload.endDate === undefined || job.endDate === payload.endDate);
}

function matchesTeam(job: OperationalJobDetail, supervisorId: number, technicianIds: readonly number[]) {
  const ids = new Set(technicianIds);
  return job.supervisor.id === supervisorId && job.technicians.length === ids.size &&
    job.technicians.every(technician => ids.has(technician.id));
}

function throwIfJobAborted(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Request cancelled", "AbortError");
}

function decodeUpdatedJob(body: unknown, id: number, submittedVersion: number) {
  const job = decodeJobDetail(body, "management", id, "en_proceso");
  // D3 PATCH, assignments and versions increments effective writes once and preserves the version of no-ops.
  if (job.version !== submittedVersion && job.version !== submittedVersion + 1) throw new Error("Invalid job update version");
  return job;
}

export function createJobsApi(options: Options = {}): JobsApi {
  async function execute<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    throwIfJobAborted(signal);
    try {
      return await run();
    } catch (error) {
      if (error instanceof AppError && error.status === 401 && (!signal.aborted || isTimeoutError(signal.reason))) {
        window.dispatchEvent(new Event("omega:session-required"));
      }
      throw error;
    }
  }

  async function send<T>(path: string, endpoint: JobEndpoint, signal: AbortSignal, decode: (body: unknown) => T,
    method = "GET", payload?: JobPayload, key?: string, validateResponse?: (decoded: T, response: Response) => void) {
    const technicianCount = payload && "technicianIds" in payload ? payload.technicianIds?.length : undefined;
    const request = createHttpClient({
      ...options,
      baseUrl: new URL("/api/", window.location.origin).href,
      translateError: (body, status) => translateJobError(body, status, endpoint, technicianCount),
    });
    const pending = request(path, {
      action: "completar la solicitud de obras",
      method, signal, credentials: "same-origin", cache: "no-store", preserveClientErrorStatus: true,
      preserveUnauthorizedOnCallerTimeout: true,
      validateResponse,
      ...(payload && {
        headers: {
          "Content-Type": "application/json", "X-Omega-Request": "1",
          ...(key && { "Idempotency-Key": key }),
        },
        body: JSON.stringify(payload),
      }),
      decode: (body, status) => {
        if (status !== (method === "POST" ? 201 : 200)) throw new Error("Invalid jobs response status");
        return decode(body);
      },
    });
    try {
      const result = await pending;
      if (!signal.aborted) return result;
    } catch (error) {
      if (!signal.aborted || (isTimeoutError(signal.reason) && error instanceof AppError && error.status === 401)) {
        throw error;
      }
    }
    const reason: unknown = signal.reason;
    // D3 Concurrency and idempotency requires reconciliation when a dispatched write times out.
    if (method !== "GET" && isTimeoutError(reason)) throw reason;
    throw new DOMException("Request cancelled", "AbortError");
  }

  function validated<T>(result: ValidationResult<T>, operation: JobOperation): T {
    if (result.errors) throw jobValidationFailure(result.errors, operation);
    return result.value;
  }

  function jobPath(id: number) {
    if (!isInt32(id)) throw new JobFailure("INVALID_JOB_ID", undefined, {
      message: "El identificador de la obra no es válido.", fields: {}, recovery: "return-to-list",
    });
    return `jobs/${id}`;
  }

  return {
    listJobs: (filters, role, signal) => execute(signal, () => {
      const requested = { ...filters };
      const query = validated(serializeJobQuery("jobs", requested), "query");
      return send(`jobs?${query.params}`, "jobs", signal,
        body => decodeJobPage(body, query, item => decodeJobSummary(item, role, requested.status)));
    }),
    getJob: (id, role, signal) => execute(signal,
      () => send(jobPath(id), "read", signal, body => decodeJobDetail(body, role, id))),
    createJob: (input, idempotencyKey, signal) => execute(signal, () => {
      const payload = validated(validateCreateJob(input), "create");
      const key = validated(normalizeIdempotencyKey(idempotencyKey), "create");
      return send("jobs", "create", signal,
        body => decodeJobDetail(body, "management", undefined, "en_proceso"), "POST", payload, key, (job, response) => {
          if (job.jobCode !== payload.jobCode || job.version !== 1 ||
              !matchesMetadata(job, { ...payload, description: payload.description ?? null }) ||
              !matchesTeam(job, payload.supervisorId, payload.technicianIds ?? []) ||
              response.headers.get("Location") !== `/api/jobs/${job.id}`) {
            throw new Error("Invalid job creation receipt");
          }
        });
    }),
    updateJob: (id, input, signal, current) => execute(signal, () => {
      const path = jobPath(id);
      const payload = validated(validateUpdateJob(input, current), "update");
      const { version, ...submitted } = payload;
      const expected = { ...submitted };
      let expectedVersion: number | undefined;
      if (current) {
        expected.startDate ??= current.startDate;
        expected.endDate ??= current.endDate;
        const stored = { ...current, clientId: current.client?.id };
        const submittedFields = metadataFields.filter(field => submitted[field] !== undefined);
        // D3 PATCH, assignments and versions increments effective writes once.
        if (submittedFields.some(field => stored[field] !== undefined && stored[field] !== submitted[field])) {
          expectedVersion = version + 1;
        } else if (submittedFields.every(field => stored[field] !== undefined)) {
          expectedVersion = version;
        }
      }
      return send(path, "metadata", signal, body => {
        const job = decodeUpdatedJob(body, id, version);
        if (!matchesMetadata(job, expected) || (expectedVersion !== undefined && job.version !== expectedVersion)) {
          throw new Error("Invalid job metadata update");
        }
        return job;
      }, "PATCH", payload);
    }),
    replaceAssignments: (id, input, signal) => execute(signal, () => {
      const path = `${jobPath(id)}/assignments`;
      const payload = validated(validateJobAssignments(input), "update");
      return send(path, "assignments", signal, body => {
        const job = decodeUpdatedJob(body, id, payload.version);
        if (!matchesTeam(job, payload.supervisorId, payload.technicianIds)) {
          throw new Error("Invalid job assignment replacement");
        }
        return job;
      }, "PUT", payload);
    }),
    listAssignableAccounts: (filters, signal) => execute(signal, () => {
      const requested = { ...filters };
      const query = validated(serializeJobQuery("accounts", requested), "query");
      return send(`jobs/assignable-accounts?${query.params}`, "accounts", signal,
        body => decodeJobPage(body, query, item => decodeAssignableAccount(item, requested.role)));
    }),
    listAgenda: (filters, signal) => execute(signal, () => {
      const requested = { ...filters };
      const query = validated(serializeJobQuery("agenda", requested), "query");
      return send(`agenda?${query.params}`, "agenda", signal,
        body => decodeJobPage(body, query, item => decodeAgendaItem(item, requested.status)));
    }),
  };
}

const recoveryStatuses = ["en_proceso", "finalizada"] as const satisfies readonly JobStatus[];

export async function findJobByCode<R extends JobReadRole>(
  api: Pick<JobsApi, "listJobs">, code: string, role: R, signal: AbortSignal,
) {
  const jobCode = code.trim();
  // D3 Agenda and form lookups requires explicit status even for the Concurrency and idempotency recovery query.
  for (const status of recoveryStatuses) {
    let offset = 0;
    do {
      throwIfJobAborted(signal);
      const page = await api.listJobs({ status, q: jobCode, limit: jobPageSize, offset }, role, signal);
      throwIfJobAborted(signal);
      const match = page.items.find(job => job.jobCode === jobCode);
      if (match) return match;
      offset += page.limit;
      if (offset >= page.total) break;
    } while (isInt32(offset, 0));
  }
}
