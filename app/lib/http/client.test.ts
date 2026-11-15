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
