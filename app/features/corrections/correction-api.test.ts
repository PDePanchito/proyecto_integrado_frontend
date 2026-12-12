import { afterEach, expect, it, vi } from "vitest";
import { AppError } from "../../lib/http/errors";
import { captureFields, decodePageProjection } from "../../lib/http/response-data";
import { CorrectionFailure, createCorrectionApi, isCorrectionOutcomeUnknown } from "./correction-api";

const reversals = "inventory/reversal-requests";
const requestPath = "inventory/movements/4/reversal-requests";
const signal = () => new AbortController().signal;

function decodeId(body: unknown) {
  const { id } = captureFields(body, ["id"]);
  if (typeof id !== "number") throw new Error("Invalid correction ID");
  return { id };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("uses a cookie-backed no-store GET and lets the caller decode pagination and detail", async () => {
  const page = { items: [{ id: 4 }], total: 1, limit: 20, offset: 0 };
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(page)).mockResolvedValueOnce(Response.json({ id: 4 }));
  const api = createCorrectionApi({ fetcher });
  await expect(api.get(`${reversals}?limit=20&offset=0`, signal(), body =>
    decodePageProjection(body, { limit: 20, offset: 0 }, 2147483647, decodeId))).resolves.toEqual(page);
  await expect(api.get("inventory/movements/4", signal(), decodeId)).resolves.toEqual({ id: 4 });
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
    `${window.location.origin}/api/${reversals}?limit=20&offset=0`, `${window.location.origin}/api/inventory/movements/4`,
  ]);
  for (const [, options] of fetcher.mock.calls) {
    expect(options).toMatchObject({ method: "GET", cache: "no-store", credentials: "same-origin", redirect: "error" });
    expect(options?.body).toBeUndefined();
    expect(new Headers(options?.headers).has("Idempotency-Key")).toBe(false);
  }
});

it("reuses captured bytes and UUID after timeout and shares concurrent sends", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(Response.json({ id: 9 }, { status: 201 }));
  const input = { reason: "Motivo original" };
  const operation = createCorrectionApi({ fetcher, timeoutMs: 50 }).preparePost(requestPath, input, decodeId);
  input.reason = "Este cambio no pertenece al intento";

  const first = expect(operation.send(signal())).rejects.toMatchObject({ code: "TIMEOUT" });
  const duplicate = expect(operation.send(signal())).rejects.toMatchObject({ code: "TIMEOUT" });
  expect(fetcher).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(50);
  await Promise.all([first, duplicate]);

  await expect(operation.send(signal())).resolves.toEqual({ id: 9 });
  await expect(operation.send(signal())).resolves.toEqual({ id: 9 });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const [initial, retry] = fetcher.mock.calls.map(([, options]) => options!);
  const headers = new Headers(initial.headers);
  expect(initial).toMatchObject({ method: "POST", body: '{"reason":"Motivo original"}', cache: "no-store", credentials: "same-origin" });
  expect(headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  expect(headers.get("Content-Type")).toBe("application/json");
  expect(headers.get("X-Omega-Request")).toBe("1");
  expect(retry.body).toBe(initial.body);
  expect(retry.headers).toEqual(initial.headers);
});

it("keeps a malformed receipt uncertain and retries with the selected status and key", async () => {
  const key = "b4ef149d-4df8-47a7-8092-2d4e639b204b";
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ id: 9 }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ id: 9 }, { headers: { Location: "/wrong" } }))
    .mockResolvedValueOnce(Response.json({ id: 9 }));
  const operation = createCorrectionApi({ fetcher }).preparePost(`${reversals}/9/decision`, { action: "reject", reason: "No corresponde" },
    decodeId, { status: 200, key, validateResponse: (_receipt, response) => {
      if (response.headers.has("Location")) throw new Error("Unexpected decision Location");
    } });
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(operation.send(signal())).rejects.toSatisfy((error: unknown) =>
      error instanceof AppError && error.code === "INVALID_RESPONSE" && isCorrectionOutcomeUnknown(error));
  }
  await expect(operation.send(signal())).resolves.toEqual({ id: 9 });
  expect(fetcher.mock.calls.map(([, options]) => new Headers(options?.headers).get("Idempotency-Key"))).toEqual([key, key, key]);
});

it("translates known field and conflict codes without exposing unknown values or server text", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: "VALIDATION_FAILED", message: "privado", details: [
      { field: "reason", code: "REQUIRED", value: "privado" }, null, { field: "__proto__", code: "REQUIRED" },
    ] }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ code: "REVERSAL_PENDING", message: "privado" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ code: "privado", message: "privado" }, { status: 409 }));
  const api = createCorrectionApi({ fetcher });
  await expect(api.get(reversals, signal(), decodeId)).rejects.toSatisfy((error: unknown) =>
    error instanceof CorrectionFailure && error.fields.reason === "Ingresa un motivo." && Object.keys(error.fields).length === 1 &&
    !error.message.includes("privado"));
  await expect(api.get(reversals, signal(), decodeId)).rejects.toSatisfy((error: unknown) =>
    error instanceof CorrectionFailure && error.code === "REVERSAL_PENDING" && !isCorrectionOutcomeUnknown(error, true));
  await expect(api.get(reversals, signal(), decodeId)).rejects.toSatisfy((error: unknown) =>
    error instanceof AppError && error.code === "HTTP_409" && !error.message.includes("privado") && isCorrectionOutcomeUnknown(error, true));
});

it("forwards a live 401 to the session boundary and ignores a cancelled response", async () => {
  const dispatch = vi.spyOn(window, "dispatchEvent");
  let finish!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  const api = createCorrectionApi({ fetcher });
  const controller = new AbortController();
  const cancelled = api.get(reversals, controller.signal, decodeId);
  controller.abort();
  finish(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
  expect(dispatch.mock.calls.filter(([event]) => event.type === "omega:session-required")).toHaveLength(0);
  await expect(api.get(reversals, signal(), decodeId)).rejects.toMatchObject({ status: 401 });
  expect(dispatch.mock.calls.filter(([event]) => event.type === "omega:session-required")).toHaveLength(1);
});
