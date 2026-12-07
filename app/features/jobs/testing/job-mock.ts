import { parse as parseContentType } from "content-type";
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

type JobsMockContext = { origin?: string; wireFraming?: boolean };

// Client search is not mocked. The real API matches q against the dotless rut_key:
// 66666666 and 66666666-6 match, but 66.666.666-6 does not.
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

function responseHeaders(initial?: HeadersInit) {
  const headers = new Headers(initial);
  headers.set("Cache-Control", "no-store");
  // Keep this literal in the handler so the production guard can detect a handler-only chunk.
  headers.set("X-Omega-Mock", "OMEGA_D3_MOCK_ONLY_V1");
  return headers;
}

function response(body: unknown, status = 200, location?: string) {
  const headers = responseHeaders();
  if (location !== undefined) headers.set("Location", location);
  return Response.json(body, { status, headers });
}

const maxBytes = 100 * 1024;
function cancel(reader: ReadableStreamDefaultReader, reason?: unknown) {
  // Mock-only: a broken stream cancellation must not replace the original error.
  void reader.cancel(reason).catch(() => {});
}

async function jsonBytes(request: Request) {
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

function decodeUnicode(bytes: Uint8Array, encoding: string): string {
  // body-parser's iconv decoder strips a leading BOM and replaces invalid UTF-8.
  if (encoding === "utf8") return new TextDecoder().decode(bytes);
  if (encoding === "utf7" || encoding === "utf7imap") {
    const input = Array.from(bytes, byte => String.fromCharCode(byte)).join("");
    const shift = encoding === "utf7" ? /\+([a-z0-9+/]*)(?:-|(?=[^a-z0-9+/])|$)/gi : /&([a-z0-9+/,]*)(?:-|(?=[^a-z0-9+,])|$)/gi;
    return input.replace(shift, (match, base64: string) => {
      if (match.length === 2 && match.endsWith("-") && !base64) return match[0];
      // A decoder consumes only complete bytes and the UTF-16 decoder ignores a trailing byte.
      const whole = base64.length % 4 === 1 ? base64.slice(0, -1) : base64;
      return decodeUnicode(Uint8Array.from(atob(whole.replaceAll(",", "/")), c => c.charCodeAt(0)), "utf16be");
    }).replace(/^\uFEFF/, "");
  }

  const width = encoding.startsWith("utf16") ? 2 : 4;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // For UTF-16 and UTF-32 without an endian suffix, a BOM or the first ASCII JSON token
  // identifies the byte order. LE is the fallback for incomplete input.
  const littleEndian = encoding.endsWith("le") || (!encoding.endsWith("be") &&
    (bytes.byteLength < width || bytes[0] !== 0 && bytes[0] !== 0xfe));
  let decoded = "";
  for (let offset = 0; offset + width <= bytes.byteLength; offset += width) {
    const value = width === 2 ? view.getUint16(offset, littleEndian) : view.getUint32(offset, littleEndian);
    decoded += String.fromCodePoint(value <= 0x10ffff ? value : 0xfffd);
  }
  if (width === 4 && bytes.byteLength % width !== 0) decoded += "\uFFFD";
  return decoded.replace(/^\uFEFF/, "");
}

function bodyFraming(request: Request, wireFraming?: boolean) {
  const length = request.headers.get("Content-Length");
  if (length !== null && !Number.isNaN(Number(length))) return Number(length);
  if (request.headers.has("Transfer-Encoding")) return "chunked";
  // For a raw HTTP request, type-is only considers the two framing headers.
  if (wireFraming) return undefined;
  if (request.body !== null) return "implicit";
  // Only POST/PUT/PATCH reach the JSON parser. Undici sends length 0 for
  // those mutations when Fetch has no body.
  return 0;
}

function withImplicitLength(request: Request): Request {
  // Fetch hides the length and source of a Request body. Constructing a no-cors
  // POST accepts known-size bodies but rejects streaming sources before reading
  // them. Use the resulting request so we don't tee or buffer the upload twice.
  try {
    return new Request(request, { method: "POST", mode: "no-cors", headers: {} });
  } catch {
    return reject(415, "UNSUPPORTED_MEDIA_TYPE");
  }
}

async function jsonBody(request: Request, contentType: string, wireFraming?: boolean): Promise<unknown> {
  const framing = bodyFraming(request, wireFraming);
  if (framing === undefined) return undefined;
  const label = parseContentType(contentType).parameters.charset?.toLowerCase() || "utf-8";
  if (!label.startsWith("utf-")) reject(415, "UNSUPPORTED_MEDIA_TYPE");
  // Mock-only: accept identity content encoding (the preview does not decompress uploads).
  const compression = request.headers.get("Content-Encoding")?.toLowerCase();
  if (compression && compression !== "identity") reject(415, "UNSUPPORTED_MEDIA_TYPE");
  // raw-body checks the known length before looking up the decoder, and only
  // checks accumulated bytes after decoder lookup for a chunked upload.
  if (typeof framing === "number" && framing > maxBytes) reject(413, "PAYLOAD_TOO_LARGE");

  // Match the charset families and alias normalization used by body-parser's iconv decoder.
  const encoding = label.replace(/:\d{4}$|[^0-9a-z]/g, "");
  if (!/^utf(?:8|16(?:le|be)?|32(?:le|be)?|7(?:imap)?)$/.test(encoding)) {
    if (framing === "implicit") await jsonBytes(withImplicitLength(request));
    reject(415, "UNSUPPORTED_MEDIA_TYPE");
  }
  const bytes = await jsonBytes(request);
  try {
    const json = decodeUnicode(bytes, encoding);
    return json.length === 0 ? {} : JSON.parse(json);
  } catch {
    reject(400, "BAD_REQUEST");
  }
}

// Fingerprint the original JSON, before applying schema defaults or normalizing fields.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(Reflect.get(value, key))}`).join(",")}}`;
  }
  return JSON.stringify(value);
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
        const headers = responseHeaders(fault.headers);
        headers.set("Content-Type", "application/json");
        headers.delete("Set-Cookie");
        return new Response(fault.body, { headers, status: fault.status, statusText: fault.statusText });
      }
      const { operation, rawId } = route(url.pathname, request.method);
      const mutation = request.method !== "GET";
      const contentType = request.headers.get("Content-Type") ?? "";
      if (mutation) {
        if ((request.headers.get("Origin") ?? context?.origin) !== allowedOrigin ||
          request.headers.get("X-Omega-Request") !== "1") reject(403, "REQUEST_ORIGIN_REJECTED");
        if (contentType.split(";")[0].trim().toLowerCase() !== "application/json") reject(415, "UNSUPPORTED_MEDIA_TYPE");
      }
      const params = url.searchParams;
      if ((mutation || operation === "read") && params.size) invalid("query", "UNEXPECTED_PARAMETER");
      // A native GET cannot carry a body, but a proxy can report framing.
      if (!mutation && (request.body || Number(request.headers.get("Content-Length")) > 0 ||
        request.headers.get("Transfer-Encoding"))) invalid("body", "UNEXPECTED_PARAMETER");
      const body = mutation ? await jsonBody(request, contentType, context?.wireFraming) : undefined;
      const actor = await resolveActor(request);
      request.signal.throwIfAborted();
      const session = unwrap(store.authorizeOperation(actor, permissions[operation]));

      // Job list and filters / Agenda and form lookups: forbidden filter presence wins over value validation.
      if (session.role !== "management" && (operation === "jobs" || operation === "agenda") &&
        ["supervisorId", "technicianId", "accountId"].some(key => params.has(key))) reject(403, "FORBIDDEN");

      switch (operation) {
        case "jobs": return response(unwrap(store.listJobs(session, listQuery(params))));
        case "agenda": return response(unwrap(store.listAgenda(session, agendaQuery(params))));
        case "accounts": return response(unwrap(store.listAssignableAccounts(session, accountsQuery(params))));
        case "read": return response(unwrap(store.getJob(session, idFrom(rawId!))));
        case "patch": {
          const input = patchInput(body);
          return response(unwrap(store.updateJob(session, idFrom(rawId!), input)));
        }
        case "assign": {
          const input = assignmentInput(body);
          return response(unwrap(store.replaceAssignments(session, idFrom(rawId!), input)));
        }
        case "create": {
          const key = createKey(request.headers.get("Idempotency-Key"));
          const input = createInput(body);
          const fingerprint = `POST /api/jobs\n${canonical(body)}`;
          const result = unwrap(store.createJob(session, input, { key, fingerprint }));
          return response(result.body, 201, `${jobs}/${result.body.id}`);
        }
      }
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
