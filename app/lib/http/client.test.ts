import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpClient } from "./client";
import { responseError } from "./errors";

const options = { action: "cargar las obras", decode: (body: unknown) => body };
const baseUrl = "https://api.example.test/v1/";
const setup = (response: Response) => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
  return { fetcher, request: createHttpClient({ baseUrl, fetcher }) };
};
afterEach(() => vi.useRealTimers());

describe("HTTP boundary", () => {
  it("decodes JSON, passes cancellation, and does not assume session transport", async () => {
    const { request, fetcher } = setup(Response.json({ name: "Obra de ejemplo" }));
    await expect(request("jobs", options)).resolves.toEqual({ name: "Obra de ejemplo" });
    expect(fetcher).toHaveBeenCalledWith(new URL(`${baseUrl}jobs`), expect.objectContaining({
      credentials: "omit", redirect: "error", signal: expect.any(AbortSignal),
    }));
  });

  it("lets an adapter explicitly decode an empty 204 response", async () => {
    const { request } = setup(new Response(null, { status: 204 }));
    await expect(request("jobs/1", { ...options, method: "DELETE" })).resolves.toBeUndefined();
  });

  it.each(["https://evil.test/jobs", "//evil.test/jobs", "/jobs", "../jobs", ""]) (
    "rejects paths outside the API base: %s", async (path) => {
      const { request, fetcher } = setup(Response.json([]));
      await expect(request(path, options)).rejects.toThrow("relative");
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it.each([new Response("<html>Private stack</html>"), Response.json({ wrong: true })])(
    "rejects malformed or unexpected success responses", async (response) => {
      const { request } = setup(response);
      await expect(request("jobs", { ...options, decode: () => { throw new Error("Wrong schema"); } }))
        .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    },
  );

  it.each([401, 403, 404, 409, 422, 429, 500])("uses safe Spanish feedback for HTTP %s", async (status) => {
    const { request } = setup(Response.json({ message: "SECRET SQL password" }, { status }));
    await expect(request("jobs", options)).rejects.toMatchObject({ status, message: expect.stringContaining("No se pudo cargar las obras:") });
  });

  it("supports explicit translations without exposing untranslated legacy messages", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code: "TEST_CONFLICT" }, { status: 409 }));
    const request = createHttpClient({ baseUrl, fetcher, translateError: (body) =>
      (body as { code?: string })?.code === "TEST_CONFLICT"
        ? { reason: "el dato de prueba ya existe", recovery: "Revisa el registro de ejemplo." } : undefined,
    });
    await expect(request("examples", options)).rejects.toThrow("el dato de prueba ya existe");
    const error = responseError(new Response(null, { status: 500, headers: { "x-request-id": "unsafe/id" } }), options.action);
    expect(error.requestId).toBeUndefined();
    expect(error.message).not.toMatch(/SECRET|SQL|password/);
    expect(responseError(new Response(null, { status: 500, headers: { "x-request-id": "req-123" } }), options.action).requestId).toBe("req-123");
  });

  it("does not retry a failed mutation or claim it was saved", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));
    const request = createHttpClient({ baseUrl, fetcher });
    await expect(request("jobs", { ...options, method: "POST" })).rejects.toMatchObject({ code: "NETWORK" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("distinguishes a timeout from caller cancellation", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));
    const request = createHttpClient({ baseUrl, fetcher, timeoutMs: 100 });
    const timeout = expect(request("jobs", options)).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(100);
    await timeout;
    const controller = new AbortController();
    const cancelled = expect(request("jobs", { ...options, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await cancelled;
  });
});

it("normalizes an API base without a trailing slash", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
  const request = createHttpClient({ baseUrl: "https://api.example.test/v1", fetcher });
  await expect(request("jobs", options)).resolves.toEqual({ ok: true });
  expect(fetcher.mock.calls[0][0]).toEqual(new URL("https://api.example.test/v1/jobs"));
});

it.each(["ftp://api.example.test/v1/", "https://user@api.example.test/v1/", "https://:pass@api.example.test/v1/"])(
  "rejects an unsupported API base %s before fetch", baseUrl => {
    const fetcher = vi.fn<typeof fetch>();
    expect(() => createHttpClient({ baseUrl, fetcher })).toThrow("HTTP(S) URL without credentials");
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it("keeps the legacy AbortError fallback for a null cancellation reason", async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(null);
  const request = createHttpClient({ baseUrl, fetcher });
  await expect(request("jobs", { ...options, signal: AbortSignal.abort(null) })).rejects.toMatchObject({ name: "AbortError" });
});

it("supports an opt-in deadline without a caller signal", async () => {
  const { request } = setup(Response.json({ ok: true }));
  await expect(request("jobs", options, { preserveClientErrors: true })).resolves.toEqual({ ok: true });
});

it("releases the body when cancellation lands between headers and body consumption", async () => {
  const caller = new AbortController();
  const reason = new DOMException("Navigation", "AbortError");
  const cancel = vi.fn();
  const stream = new ReadableStream({ cancel });
  const response = new Response(stream);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(() => {
    queueMicrotask(() => caller.abort(reason));
    return Promise.resolve(response);
  });
  const request = createHttpClient({ baseUrl, fetcher });
  await expect(request("jobs", { ...options, signal: caller.signal }, { preserveClientErrors: true }))
    .rejects.toBe(reason);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(reason);
  expect(stream.locked).toBe(false);
});

it("cancels a native response body when a chunk contains invalid UTF-8", async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([0xff])); },
    cancel,
  });
  const { request } = setup(new Response(stream));
  const decode = vi.fn();
  await expect(request("jobs", { ...options, decode }, { preserveClientErrors: true }))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  expect(decode).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
  expect(stream.locked).toBe(false);
});

it("rejects malformed JSON under the opt-in deadline", async () => {
  const response = new Response('{"id":');
  const { request } = setup(response);
  const decode = vi.fn();
  await expect(request("jobs", { ...options, decode }, { preserveClientErrors: true })).rejects.toMatchObject({
    code: "INVALID_RESPONSE",
  });
  expect(response.bodyUsed).toBe(true);
  expect(response.body?.locked).toBe(false);
  expect(decode).not.toHaveBeenCalled();
});

it("rejects valid JSON followed by a truncated UTF-8 sequence", async () => {
  const response = new Response(new Uint8Array([
    ...new TextEncoder().encode('{"items":[],"total":0,"limit":20,"offset":0}'),
    0xf0, 0x9f,
  ]));
  const { request } = setup(response);
  const decode = vi.fn();
  await expect(request("clients", { ...options, decode }, { preserveClientErrors: true })).rejects.toMatchObject({
    code: "INVALID_RESPONSE",
  });
  expect(response.bodyUsed).toBe(true);
  expect(response.body?.locked).toBe(false);
  expect(decode).not.toHaveBeenCalled();
});

it("decodes a UTF-8 character split across response chunks", async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([...encoder.encode('{"name":"Mu'), 0xc3]));
      controller.enqueue(new Uint8Array([0xb1, ...encoder.encode('oz"}')]));
      controller.close();
    },
  });
  const { request } = setup(new Response(stream));
  await expect(request("clients", options, { preserveClientErrors: true })).resolves.toEqual({ name: "Muñoz" });
  expect(stream.locked).toBe(false);
});

it("keeps a received server failure under the opt-in deadline", async () => {
  const { request } = setup(Response.json({ message: "Private server error" }, {
    status: 503, headers: { "x-request-id": "req-503" },
  }));
  const decode = vi.fn();
  await expect(request("jobs", { ...options, decode }, { preserveClientErrors: true })).rejects.toMatchObject({
    code: "HTTP_503", status: 503, requestId: "req-503",
    message: expect.stringContaining("el servidor no pudo completar la operación"),
  });
  expect(decode).not.toHaveBeenCalled();
});

it("maps a rejected fetch to NETWORK under the opt-in deadline", async () => {
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));
  const request = createHttpClient({ baseUrl, fetcher });
  await expect(request("jobs", options, { preserveClientErrors: true })).rejects.toMatchObject({
    code: "NETWORK", status: undefined,
  });
  expect(fetcher).toHaveBeenCalledOnce();
});

it("times out a pending fetch and cancels its late response body", async () => {
  vi.useFakeTimers();
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  const fetcher = vi.fn<typeof fetch>().mockReturnValue(promise);
  const request = createHttpClient({ baseUrl, fetcher, timeoutMs: 100 });
  const decode = vi.fn();
  const operation = request("jobs", { ...options, decode }, { preserveClientErrors: true });
  const timeout = expect(operation).rejects.toMatchObject({ code: "TIMEOUT" });
  await vi.advanceTimersByTimeAsync(99);
  const transportSignal = fetcher.mock.calls[0][1]?.signal;
  expect(transportSignal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await timeout;
  expect(transportSignal?.aborted).toBe(true);

  const cancel = vi.fn();
  resolve(new Response(new ReadableStream({ cancel })));
  await vi.advanceTimersByTimeAsync(0);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(transportSignal?.reason);
  expect(decode).not.toHaveBeenCalled();
});

it("preserves caller cancellation when native stream cleanup rejects", async () => {
  const caller = new AbortController();
  const cancel = vi.fn().mockRejectedValue(new Error("Stream cleanup failed"));
  const stream = new ReadableStream({ cancel });
  const { request } = setup(new Response(stream));
  const decode = vi.fn();
  const operation = request("jobs", { ...options, decode, signal: caller.signal }, { preserveClientErrors: true });
  await vi.waitFor(() => expect(stream.locked).toBe(true));
  caller.abort();
  await expect(operation).rejects.toBe(caller.signal.reason);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(caller.signal.reason);
  expect(stream.locked).toBe(false);
  expect(decode).not.toHaveBeenCalled();
});
