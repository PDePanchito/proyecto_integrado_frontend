import { createHttpClient } from "../../lib/http/client";
import { AppError, isTimeoutError } from "../../lib/http/errors";
import { utcInstant } from "../../lib/http/response-data";
import type { AssignableAccountFilters, AssignmentRole, CreateJobInput, JobReadRole, JobsApi, JobStatus, OperationalJobDetail, ReplaceJobAssignmentsInput, UpdateJobInput } from "./job";
import {
  captureJobSnapshot, decodeAgendaItem, decodeAssignablePage, decodeJobDetail, decodeRegisterPage, decodeScheduledPage,
} from "./job-decoders";
import { JobFailure, jobValidationFailure, translateJobError, type JobEndpoint } from "./job-errors";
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

function matchesTeam(supervisor: number, technicians: readonly number[], supervisorId: number, technicianIds: readonly number[]) {
  const remaining = new Set(technicianIds);
  return supervisor === supervisorId && technicians.length === technicianIds.length &&
    technicians.every(id => remaining.delete(id));
}

type JobSnapshot = ReturnType<typeof captureSnapshot>;

function matchesWrite(job: OperationalJobDetail, current: JobSnapshot, changed: boolean) {
  const createdAt = utcInstant(current.createdAt);
  const previousWrite = utcInstant(current.updatedAt);
  const updatedAt = utcInstant(job.updatedAt);
  return job.version === current.version + Number(changed) &&
    job.jobCode === current.jobCode && job.status === current.status && job.closedAt === current.closedAt &&
    job.budget === current.budget && utcInstant(job.createdAt) === createdAt &&
    (changed ? updatedAt >= createdAt && updatedAt >= previousWrite : updatedAt === previousWrite);
}

// This stays with the lookup filters when a caller composes the request signal.
const recoveryContext = Symbol("duplicate job recovery");
type Recovery = { failure?: AppError };

function writeNotSent() {
  return new JobFailure("WRITE_NOT_SENT", undefined, {
    message: "No se envió la solicitud. Puedes volver a intentarlo.", fields: {}, recovery: "retry",
  });
}

function throwIfJobAborted(signal: AbortSignal, unsentWrite = false) {
  if (!signal.aborted) return;
  if (unsentWrite) throw writeNotSent();
  if (isTimeoutError(signal.reason)) throw signal.reason;
  throw new DOMException("Request cancelled", "AbortError");
}

function invalidSnapshot(): never {
  throw new JobFailure("INVALID_JOB_SNAPSHOT", undefined, {
    message: "Los datos de la obra no coinciden con la solicitud. Vuelve a cargar el detalle antes de guardar.",
    fields: {}, recovery: "refresh-and-review",
  });
}

function captureSnapshot(current: OperationalJobDetail, id: number) {
  try {
    return captureJobSnapshot(current, id);
  } catch {
    invalidSnapshot();
  }
}

function receivedClientError(error: unknown): error is AppError {
  if (!(error instanceof AppError)) return false;
  const status = error.status;
  return status !== undefined && status >= 400 && status < 500;
}

export function createJobsApi(options: Options = {}): JobsApi {
  async function execute<T>(signal: AbortSignal, run: () => Promise<T>, write = false, recovery?: Recovery): Promise<T> {
    throwIfJobAborted(signal, write);
    let result: T;
    try {
      result = await run();
    } catch (error) {
      const received = error !== signal.reason && receivedClientError(error);
      if (!received || !isTimeoutError(signal.reason)) throwIfJobAborted(signal);
      if (received) {
        if (recovery) recovery.failure = error;
        if (error.status === 401) window.dispatchEvent(new Event("omega:session-required"));
        if (!isTimeoutError(signal.reason)) throwIfJobAborted(signal);
      }
      throw error;
    }
    throwIfJobAborted(signal);
    return result;
  }

  function send<T>(path: string, endpoint: JobEndpoint, signal: AbortSignal, decode: (body: unknown) => T,
    method = "GET", payload?: JobPayload, key?: string, validateResponse?: (decoded: T, response: Response) => void) {
    const technicianIds = payload && "technicianIds" in payload ? payload.technicianIds : undefined;
    const request = createHttpClient({
      ...options,
      baseUrl: new URL("/api/", window.location.origin).href,
      translateError: (body, status) => translateJobError(body, status, endpoint, technicianIds),
    });
    const init = {
      action: "completar la solicitud de obras",
      method, signal, credentials: "same-origin", cache: "no-store",
      ...(payload && {
        headers: {
          "Content-Type": "application/json", "X-Omega-Request": "1",
          ...(key && { "Idempotency-Key": key }),
        },
        body: JSON.stringify(payload),
      }),
      decode: (body: unknown, status: number) => {
        if (status !== (method === "POST" ? 201 : 200)) throw new Error("Invalid jobs response status");
        return decode(body);
      },
    } as const;
    return request(path, init, { preserveClientErrors: true, validateResponse });
  }

  function validated<T>(result: ValidationResult<T>, endpoint: JobEndpoint): T {
    if (result.errors) throw jobValidationFailure(result.errors, endpoint);
    return result.value;
  }

  function jobPath(id: number) {
    if (!isInt32(id)) throw new JobFailure("INVALID_JOB_ID", undefined, {
      message: "El identificador de la obra no es válido.", fields: {}, recovery: "return-to-list",
    });
    return `jobs/${id}`;
  }

  return {
    listJobs: (filters, role, signal) => {
      const recovery = (filters as typeof filters & { [recoveryContext]?: Recovery })?.[recoveryContext];
      return execute(signal, () => {
        const query = validated(serializeJobQuery("jobs", filters), "jobs");
        return send(`jobs?${query.params}`, "jobs", signal,
          body => decodeRegisterPage(body, query, query.filters, role));
      }, false, recovery);
    },
    getJob: (id, role, signal) => execute(signal,
      () => send(jobPath(id), "read", signal, body => decodeJobDetail(body, role, id))),
    createJob: (input, idempotencyKey, signal) => execute(signal, () => {
      const payload = validated(validateCreateJob(input), "create");
      const key = validated(normalizeIdempotencyKey(idempotencyKey), "create");
      return send("jobs", "create", signal,
        body => decodeJobDetail(body, "management", undefined, "en_proceso"), "POST", payload, key, (job, response) => {
          if (job.jobCode !== payload.jobCode || job.version !== 1 ||
              !matchesMetadata(job, { ...payload, description: payload.description ?? null }) ||
              !matchesTeam(job.supervisor.id, job.technicians.map(technician => technician.id), payload.supervisorId, payload.technicianIds ?? []) ||
              response.headers.get("Location") !== `/api/jobs/${job.id}`) {
            throw new Error("Invalid job creation receipt");
          }
        });
    }, true),
    updateJob: (id, input, signal, current) => execute(signal, () => {
      const path = jobPath(id);
      const snapshot = captureSnapshot(current, id);
      const payload = validated(validateUpdateJob(input, snapshot.metadata), "metadata");
      const { version, ...submitted } = payload;
      if (snapshot.version !== version) invalidSnapshot();
      const stored = snapshot.metadata;
      const expected = { ...stored, ...submitted };
      const changed = metadataFields.some(field => expected[field] !== stored[field]);
      return send(path, "metadata", signal, body => {
        const job = decodeJobDetail(body, "management", id, "en_proceso");
        // The detail decoder verifies assignment roles. Linked display data can change independently.
        if (!matchesWrite(job, snapshot, changed) || !matchesMetadata(job, expected) ||
            !matchesTeam(job.supervisor.id, job.technicians.map(technician => technician.id), snapshot.supervisorId, snapshot.technicianIds)) {
          throw new Error("Invalid job metadata update");
        }
        return job;
      }, "PATCH", payload);
    }, true),
    replaceAssignments: (id, input, signal, current) => execute(signal, () => {
      const path = `${jobPath(id)}/assignments`;
      const snapshot = captureSnapshot(current, id);
      const payload = validated(validateJobAssignments(input), "assignments");
      if (snapshot.version !== payload.version) invalidSnapshot();
      const changed = !matchesTeam(snapshot.supervisorId, snapshot.technicianIds, payload.supervisorId, payload.technicianIds);
      const expected = snapshot.metadata;
      return send(path, "assignments", signal, body => {
        const job = decodeJobDetail(body, "management", id, "en_proceso");
        if (!matchesWrite(job, snapshot, changed) || !matchesMetadata(job, expected) ||
            !matchesTeam(job.supervisor.id, job.technicians.map(technician => technician.id), payload.supervisorId, payload.technicianIds)) {
          throw new Error("Invalid job assignment replacement");
        }
        return job;
      }, "PUT", payload);
    }, true),
    listAssignableAccounts: <R extends AssignmentRole>(filters: AssignableAccountFilters<R>, signal: AbortSignal) => execute(signal, () => {
      const query = validated(serializeJobQuery("accounts", filters), "accounts");
      return send(`jobs/assignable-accounts?${query.params}`, "accounts", signal,
        body => decodeAssignablePage(body, query, query.filters.role as R));
    }),
    listAgenda: (filters, signal) => execute(signal, () => {
      const query = validated(serializeJobQuery("agenda", filters), "agenda");
      return send(`agenda?${query.params}`, "agenda", signal,
        body => decodeScheduledPage(body, query, query.filters, item => decodeAgendaItem(item, query.filters.status)));
    }),
  };
}

const recoveryStatuses = ["en_proceso", "finalizada"] as const satisfies readonly JobStatus[];

export async function findJobByCode<R extends JobReadRole>(
  api: Pick<JobsApi, "listJobs">, code: string, role: R, signal: AbortSignal,
) {
  const jobCode = code.trim();
  throwIfJobAborted(signal);
  const searchSignal = AbortSignal.any([signal]);
  const recovery: Recovery = {};
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let onAbort!: () => void;
  const interruption = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      const cancel = () => {
        if (isTimeoutError(signal.reason) && recovery.failure) {
          reject(recovery.failure);
          return;
        }
        try { throwIfJobAborted(signal); }
        catch (error) { reject(error); }
      };
      // Let the transport settle a received response, independently of the adapter's forwarding latency.
      // An adapter that never settles still loses the race on the next timer turn.
      if (isTimeoutError(signal.reason)) deadline = setTimeout(cancel, 0);
      else cancel();
    };
    searchSignal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const match = await Promise.race([interruption, search()]);
    throwIfJobAborted(signal);
    return match;
  } catch (error) {
    if (!isTimeoutError(signal.reason) || !receivedClientError(error)) throwIfJobAborted(signal);
    throw error;
  } finally {
    clearTimeout(deadline);
    searchSignal.removeEventListener("abort", onAbort);
  }

  async function search() {
    for (const status of recoveryStatuses) {
      let offset = 0;
      do {
        throwIfJobAborted(signal);
        const filters = { status, q: jobCode, limit: jobPageSize, offset };
        recovery.failure = undefined;
        const requestFilters = { ...filters, [recoveryContext]: recovery };
        const result = await api.listJobs(requestFilters, role, searchSignal);
        throwIfJobAborted(signal);
        let page;
        try {
          page = decodeRegisterPage(result, filters, filters, role);
        } catch {
          throw new AppError("INVALID_RESPONSE", "buscar la obra", "La página de obras no tiene el formato esperado.");
        }
        const job = page.items.find(item => item.jobCode === jobCode);
        if (job) return job;
        offset += jobPageSize;
        if (offset >= page.total) break;
      } while (isInt32(offset, 0));
    }
  }
}
