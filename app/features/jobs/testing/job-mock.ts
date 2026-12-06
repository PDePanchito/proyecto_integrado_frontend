import {
  accountsQuery, agendaQuery, assignmentInput, createInput, createKey, invalid, listQuery, maxId, MockHttpError,
  patchInput, reject,
} from "./job-mock-validation";
import type { JobMockStore, MockActor, StoreError, StoreResult } from "./job-store";

export type JobsMockOptions = {
  store: JobMockStore;
  resolveActor: (request: Request) => MockActor | null | undefined | Promise<MockActor | null | undefined>;
  allowedOrigin: string;
  intercept?: (request: Request) => Response | undefined | Promise<Response | undefined>;
};

type JobsMockContext = { origin?: string };

const jobs = "/api/jobs";
const accounts = `${jobs}/assignable-accounts`;
const agenda = "/api/agenda";
const jobPath = /^\/api\/jobs\/([^/]+)(\/assignments)?$/;

// Endpoints: include malformed ID segments so permission checks precede their 404.
// Mock-only: an unregistered path or method also falls through to a safe 404.
export function isJobsMockPath(pathname: string) {
  return pathname === jobs || pathname === agenda || jobPath.test(pathname);
}

type Operation = "create" | "jobs" | "accounts" | "read" | "patch" | "assign" | "agenda";
const permissions = {
  create: "manage", jobs: "read", accounts: "manage", read: "read", patch: "manage", assign: "manage", agenda: "agenda",
} as const;

function route(path: string, method: string): { operation: Operation; rawId?: string } {
  if (path === jobs) {
    if (method === "GET") return { operation: "jobs" };
    if (method === "POST") return { operation: "create" };
  } else if (path === accounts && method === "GET") {
    return { operation: "accounts" };
  } else if (path === agenda) {
    if (method === "GET") return { operation: "agenda" };
  } else {
    const match = jobPath.exec(path);
    if (match) {
      const [, rawId, assignments] = match;
      if (assignments) {
        if (method === "PUT") return { operation: "assign", rawId };
      } else {
        if (method === "GET") return { operation: "read", rawId };
        if (method === "PATCH") return { operation: "patch", rawId };
      }
    }
  }
  return reject(404, "NOT_FOUND");
}

const statuses = {
  VALIDATION_FAILED: 400, SESSION_REQUIRED: 401, FORBIDDEN: 403, NOT_FOUND: 404,
  JOB_CODE_TAKEN: 409, JOB_CLOSED: 409, VERSION_CONFLICT: 409, JOB_CLIENT_LOCKED: 409,
  IDEMPOTENCY_KEY_REUSED: 409, INTERNAL_ERROR: 500,
} satisfies Record<StoreError["code"], number>;

function unwrap<T>(result: StoreResult<T>): T {
  if (result.ok) return result.value;
  throw new MockHttpError(statuses[result.error.code], result.error);
}

function response(body: unknown, status = 200, location?: string) {
  const headers = { "Cache-Control": "no-store", ...(location === undefined ? {} : { Location: location }) };
  return Response.json(body, { status, headers });
}

const maxBytes = 100 * 1024;
const jsonType = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;

function cancel(reader: ReadableStreamDefaultReader, reason?: unknown) {
  // Mock-only: a broken stream cancellation must not replace the original error.
  void reader.cancel(reason).catch(() => {});
}

// Transport and session: enforce actual byte length before Origin and session checks.
// Mock-only: accept identity content encoding (the preview does not decompress uploads).
async function jsonBytes(request: Request) {
  const encoding = request.headers.get("Content-Encoding")?.toLowerCase() ?? "identity";
  if (!jsonType.test(request.headers.get("Content-Type") ?? "") || encoding !== "identity") {
    reject(415, "UNSUPPORTED_MEDIA_TYPE");
  }
  if (!request.body) return new Uint8Array();
  const bytes = new Uint8Array(maxBytes);
  const reader = request.body.getReader();
  const abort = () => cancel(reader);
  request.signal.addEventListener("abort", abort, { once: true });
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      request.signal.throwIfAborted();
      if (done) return bytes.subarray(0, size);
      if (size + value.byteLength > maxBytes) {
        cancel(reader);
        reject(413, "PAYLOAD_TOO_LARGE");
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    request.signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}

function parse(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    reject(400, "BAD_REQUEST");
  }
}

// Concurrency and idempotency: canonicalize the parsed value, before normalization.
function canonical(value: unknown): string {
  // Use an explicit stack so a deeply nested invalid payload can still be compared to a receipt.
  const output: string[] = [];
  const pending: (string | { node: unknown })[] = [{ node: value }];
  while (pending.length) {
    const item = pending.pop()!;
    if (typeof item === "string") {
      output.push(item);
      continue;
    }
    const { node } = item;
    if (node !== null && typeof node === "object") {
      const array = Array.isArray(node);
      const record = node as Record<string, unknown>;
      const keys = Object.keys(record);
      if (!array) keys.sort();
      output.push(array ? "[" : "{");
      pending.push(array ? "]" : "}");
      for (let i = keys.length - 1; i >= 0; i--) {
        pending.push({ node: record[keys[i]] });
        if (!array) pending.push(`${JSON.stringify(keys[i])}:`);
        if (i > 0) pending.push(",");
      }
      continue;
    }
    // Mock-only: preserve parsed numeric overflow and negative zero instead of aliasing null/zero.
    if (typeof node === "number" && !Number.isFinite(node)) output.push(node < 0 ? "-1e999" : "1e999");
    else output.push(Object.is(node, -0) ? "-0" : JSON.stringify(node));
  }
  return output.join("");
}

function idFrom(raw: string) {
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > maxId) reject(404, "NOT_FOUND");
  return Number(raw);
}

export function createJobsMockHandler({ store, resolveActor, allowedOrigin, intercept }: JobsMockOptions) {
  return async (request: Request, context?: JobsMockContext): Promise<Response> => {
    const url = new URL(request.url);
    try {
      request.signal.throwIfAborted();
      const fault = await intercept?.(request);
      request.signal.throwIfAborted();
      if (fault) {
        // Mock-only: preserve the injected stream (including broken/proxy bodies) without reading it.
        const headers = new Headers(fault.headers);
        headers.set("Cache-Control", "no-store");
        headers.set("Content-Type", "application/json");
        headers.delete("Set-Cookie");
        return new Response(fault.body, { headers, status: fault.status, statusText: fault.statusText });
      }
      const { operation, rawId } = route(url.pathname, request.method);
      const bytes = request.method === "GET" ? undefined : await jsonBytes(request);
      if (bytes && (
        (request.headers.get("Origin") ?? context?.origin) !== allowedOrigin || request.headers.get("X-Omega-Request") !== "1"
      )) {
        reject(403, "REQUEST_ORIGIN_REJECTED");
      }

      const actor = await resolveActor(request);
      request.signal.throwIfAborted();
      const session = unwrap(store.authorizeOperation(actor, permissions[operation]));
      const params = url.searchParams;

      // Job list and filters / Agenda and form lookups: forbidden filter presence wins over value validation.
      if (session.role !== "management" && (
        (operation === "jobs" && (params.has("supervisorId") || params.has("technicianId"))) ||
        (operation === "agenda" && params.has("accountId"))
      )) reject(403, "FORBIDDEN");

      const id = rawId === undefined ? undefined : idFrom(rawId);
      const detail = rawId === undefined ? undefined : unwrap(store.getJob(session, id));
      // Transport and session: a native GET cannot carry a body, but a proxy can report framing.
      if (request.method === "GET" && (request.body || Number(request.headers.get("Content-Length")) > 0 ||
        request.headers.has("Transfer-Encoding"))) invalid("body", "UNEXPECTED_PARAMETER");

      switch (operation) {
        case "jobs": return response(unwrap(store.listJobs(session, listQuery(params))));
        case "agenda": return response(unwrap(store.listAgenda(session, agendaQuery(params))));
        case "accounts": return response(unwrap(store.listAssignableAccounts(session, accountsQuery(params))));
      }

      if (url.search) invalid("query", "UNEXPECTED_PARAMETER");
      if (operation === "read") return response(detail);
      const input = parse(bytes!);
      if (operation === "create") {
        const key = createKey(request.headers.get("Idempotency-Key"));
        const fingerprint = `${request.method} ${url.pathname}\n${canonical(input)}`;
        const { body } = unwrap(store.createJob(session, () => createInput(input), { key, fingerprint }));
        return response(body, 201, `${jobs}/${body.id}`);
      }
      return response(operation === "patch"
        ? unwrap(store.updateJob(session, id, patchInput(input)))
        : unwrap(store.replaceAssignments(session, id, assignmentInput(input))));
    } catch (error) {
      request.signal.throwIfAborted();
      if (error instanceof MockHttpError) return response(error.envelope, error.status);
      return response({ code: "INTERNAL_ERROR" }, 500);
    }
  };
}

function abortError() {
  return new DOMException("Request cancelled", "AbortError");
}

function abortableResponse(response: Response, signal: AbortSignal) {
  if (signal.aborted) {
    const error = abortError();
    void response.body?.cancel(error).catch(() => {});
    throw error;
  }
  if (!response.body) return response;

  const reader = response.body.getReader();
  const cleanup = () => {
    finished = true;
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  };
  let abort: () => void;
  let finished = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      abort = () => {
        const error = abortError();
        controller.error(error);
        cancel(reader, error);
        cleanup();
      };
      signal.addEventListener("abort", abort, { once: true });
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (finished) return;
        if (done) {
          controller.close();
          cleanup();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        controller.error(error);
        cleanup();
      }
    },
    cancel(reason) {
      const cancelled = reader.cancel(reason);
      cleanup();
      return cancelled;
    },
  }, { highWaterMark: 0 });
  return new Response(body, { headers: response.headers, status: response.status, statusText: response.statusText });
}

export function createJobsMockFetch(
  handler: ReturnType<typeof createJobsMockHandler>,
  baseUrl = globalThis.location?.origin ?? "http://localhost",
): typeof fetch {
  const origin = new URL(baseUrl).origin;
  return async (input, init) => {
    const request = new Request(input instanceof Request ? input : new URL(input, baseUrl), init);
    const { signal } = request;
    if (signal.aborted) throw abortError();
    let abort!: () => void;
    const interrupted = new Promise<never>((_resolve, rejectAbort) => {
      abort = () => rejectAbort(abortError());
      signal.addEventListener("abort", abort, { once: true });
    });
    try {
      // Browsers only add the forbidden Origin header when sending a request over the network.
      return await Promise.race([interrupted, handler(request, { origin }).then(response => abortableResponse(response, signal))]);
    } finally {
      signal.removeEventListener("abort", abort);
    }
  };
}
