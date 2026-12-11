import { afterEach, expect, it, vi } from "vitest";
import { AppError } from "../../lib/http/errors";
import { createFilesApi } from "./file-api";
import { decodeFile, maxFileBytes, type FileUploadInput } from "./file";
import { translateFileError } from "./file-errors";

const metadata = { id: 31, kind: "photo", slot: "before", jobId: null, sheetId: null,
  contentType: "image/jpeg", byteSize: 1024, checksumSha256: "a".repeat(64), uploadedBy: 7,
  createdAt: "2026-12-10T12:00:00.000Z", immutableAt: null };
const signal = () => new AbortController().signal;
const input = (): FileUploadInput => ({ file: new Blob(["synthetic bytes"], { type: "image/png" }), slot: "before" });
const receipt = (body: unknown = metadata, status = 201, location: string | null = "/api/files/31") =>
  Response.json(body, { status, headers: location === null ? {} : { Location: location } });
function setup(...responses: Response[]) {
  const fetcher = vi.fn<typeof fetch>();
  for (const response of responses) fetcher.mockResolvedValueOnce(response);
  return { fetcher, api: createFilesApi({ fetcher, timeoutMs: 100 }) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it.each(["before", "during", "after", "signature", "document"] as const)("decodes the %s slot and its format", slot => {
  const file = { ...metadata, slot, kind: slot === "signature" || slot === "document" ? slot : "photo",
    contentType: slot === "signature" ? "image/png" : slot === "document" ? "application/pdf" : "image/jpeg" };
  expect(decodeFile(file)).toEqual(file);
});
it("accepts approved evidence, nanosecond timestamps and maximum file IDs", () => {
  const file = { ...metadata, id: 2147483647, jobId: 1, sheetId: 1, uploadedBy: 2147483647,
    createdAt: "2024-02-29T23:59:59.1Z", immutableAt: "2024-02-29T23:59:59.100000001Z" };
  expect(decodeFile(file)).toEqual(file);
});
it.each(Object.keys(metadata))("rejects metadata missing the required %s field", key => {
  const file: Record<string, unknown> = { ...metadata }; delete file[key];
  expect(() => decodeFile(file)).toThrow();
});
it.each([
  { id: 0 }, { id: -1 }, { id: 2147483648 }, { id: "31" }, { id: 1.5 }, { id: NaN },
  { uploadedBy: null }, { uploadedBy: 0 }, { jobId: "1" }, { jobId: 0 }, { sheetId: 0 }, { sheetId: 1 },
  { kind: "document" }, { slot: "unknown" }, { contentType: "text/html" }, { contentType: "application/pdf" },
  { slot: "signature", kind: "signature" }, { slot: "document", kind: "document" },
  { byteSize: 0 }, { byteSize: -1 }, { byteSize: 1.5 }, { byteSize: 2097153 }, { byteSize: "1024" },
  { checksumSha256: "a".repeat(64) + "\n" }, { checksumSha256: "A".repeat(64) }, { checksumSha256: "a".repeat(63) }, { checksumSha256: null },
  { createdAt: "2026-12-10T12:00:00Z\n" }, { createdAt: "2026-02-30T12:00:00Z" }, { createdAt: "2026-12-10T12:00:00+00:00" }, { createdAt: "" },
  { immutableAt: "2026-12-10T13:00:00Z" },
  { jobId: 1, sheetId: 1, immutableAt: "2026-12-10T11:59:59Z" },
  { jobId: 1, sheetId: 1, immutableAt: "2026-02-30T12:00:00Z" },
  { jobId: 1, sheetId: 1, immutableAt: "2026-12-10T13:00:00Z\n" },
  { storageKey: "private/key" }, { url: "https://untrusted.example/file" }, { originalFilename: "private.pdf" },
])("rejects malformed or contradictory metadata %j", changed => {
  expect(() => decodeFile({ ...metadata, ...changed })).toThrow();
});
it.each([null, [], "file", 31])("rejects a non-record metadata response %j", body => {
  expect(() => decodeFile(body)).toThrow();
});
it.each(["signature", "document"] as const)("enforces the 8 MiB stored %s boundary", slot => {
  const file = { ...metadata, kind: slot, slot, contentType: slot === "document" ? "application/pdf" : "image/webp" };
  expect(decodeFile({ ...file, byteSize: maxFileBytes }).byteSize).toBe(maxFileBytes);
  expect(() => decodeFile({ ...file, byteSize: maxFileBytes + 1 })).toThrow();
});
it("accepts the exact processed-photo size boundary", () => {
  expect(decodeFile({ ...metadata, byteSize: 2097152 }).byteSize).toBe(2097152);
});

it.each([undefined, 2147483647])("sends the documented multipart fields with jobId %s", async jobId => {
  const { api, fetcher } = setup(receipt({ ...metadata, jobId: jobId ?? null }), Response.json(metadata));
  const operation = api.prepareUpload({ ...input(), jobId });
  expect(operation.uploadId).toMatch(/^[a-f0-9-]{36}$/);
  await operation.send(signal());
  await api.getFile(31, signal());
  expect(String(fetcher.mock.calls[0][0])).toBe(window.location.origin + "/api/files");
  const init = fetcher.mock.calls[0][1]!;
  expect(init).toMatchObject({ method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error" });
  expect(new Headers(init.headers).get("X-Omega-Request")).toBe("1");
  expect(new Headers(init.headers).has("Content-Type")).toBe(false);
  expect(new Headers(init.headers).has("Idempotency-Key")).toBe(false);
  const form = init.body as FormData;
  expect([...form.keys()]).toEqual(["file", "uploadId", "slot", ...(jobId ? ["jobId"] : [])]);
  expect(form.get("uploadId")).toBe(operation.uploadId);
  expect(form.get("slot")).toBe("before");
  expect(form.get("jobId")).toBe(jobId ? String(jobId) : null);
  expect(form.get("file")).toMatchObject({ size: 15, type: "image/png", name: "archivo" });
  expect(String(fetcher.mock.calls[1][0])).toBe(window.location.origin + "/api/files/31");
  expect(fetcher.mock.calls[1][1]).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
  expect(fetcher.mock.calls[1][1]?.body).toBeUndefined();
});
it.each([0, -1, 1.5, 2147483648, NaN, Infinity, "31"])("rejects invalid read ID %s before HTTP", async id => {
  const { api, fetcher } = setup();
  await expect(api.getFile(id as number, signal())).rejects.toMatchObject({ code: "INVALID_FILE_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  { file: new Blob([]) }, { file: new Blob([new Uint8Array(maxFileBytes + 1)]) }, { file: "bytes" },
  { slot: "photo" }, { slot: null }, { jobId: 0 }, { jobId: "31" }, { jobId: null }, { jobId: 2147483648 },
])("rejects invalid upload input %j before HTTP", changed => {
  const { api, fetcher } = setup();
  expect(() => api.prepareUpload({ ...input(), ...changed } as FileUploadInput)).toThrow(AppError);
  expect(fetcher).not.toHaveBeenCalled();
});
it("allows the exact input size limit and leaves MIME detection to the server", () => {
  const { api, fetcher } = setup();
  expect(() => api.prepareUpload({ file: new Blob([new Uint8Array(maxFileBytes)]), slot: "before" })).not.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
it("reuses the captured bytes, UUID and context after an uncertain failure", async () => {
  const { api, fetcher } = setup();
  fetcher.mockRejectedValueOnce(new TypeError("private diagnostic")).mockResolvedValueOnce(receipt());
  const draft = input();
  const operation = api.prepareUpload(draft);
  draft.file = new Blob(["changed"]); draft.slot = "after"; draft.jobId = 99;
  await expect(operation.send(signal())).rejects.toMatchObject({ code: "NETWORK" });
  await expect(operation.send(signal())).resolves.toEqual(metadata);
  const forms = fetcher.mock.calls.map(([, init]) => init?.body as FormData);
  expect(forms[0]).not.toBe(forms[1]);
  for (const form of forms) {
    expect(form.get("uploadId")).toBe(operation.uploadId);
    expect(form.get("slot")).toBe("before"); expect(form.get("jobId")).toBeNull();
    expect(form.get("file")).toMatchObject({ size: 15, type: "image/png" });
    const text = await new Promise(resolve => {
      const reader = new FileReader(); reader.onload = () => resolve(reader.result);
      reader.readAsText(form.get("file") as Blob);
    });
    expect(text).toBe("synthetic bytes");
  }
  expect(api.prepareUpload(input()).uploadId).not.toBe(operation.uploadId);
});
it.each([
  receipt(metadata, 200), receipt(metadata, 201, null), receipt(metadata, 201, "/api/files/32"),
  receipt(metadata, 201, "https://example.com/api/files/31"), receipt({ ...metadata, slot: "after" }),
  receipt({ ...metadata, jobId: 2 }), receipt({ ...metadata, jobId: 2, sheetId: 3, immutableAt: metadata.createdAt }),
  receipt({ ...metadata, storageKey: "private" }),
])("rejects inconsistent upload receipts without claiming success %#", async response => {
  const { api } = setup(response);
  await expect(api.prepareUpload(input()).send(signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([Response.json({ ...metadata, id: 32 }), receipt(metadata), new Response("<html>secret</html>")])(
  "rejects inconsistent detail responses %#", async response => {
    const { api } = setup(response);
    await expect(api.getFile(31, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  },
);

it.each([
  [400, "VALIDATION_FAILED"], [400, "BAD_REQUEST"], [404, "NOT_FOUND"], [409, "FILE_IMMUTABLE"],
  [409, "FILE_LIMIT_REACHED"], [409, "FILE_ALREADY_ATTACHED"], [409, "FILE_IN_USE"], [409, "JOB_CLOSED"],
  [409, "IDEMPOTENCY_KEY_REUSED"], [413, "PAYLOAD_TOO_LARGE"], [415, "UNSUPPORTED_MEDIA_TYPE"],
  [503, "STORAGE_NOT_CONFIGURED"], [503, "STORAGE_UNAVAILABLE"], [503, "FILE_PROCESSING_BUSY"],
  [401, "SESSION_REQUIRED"], [403, "FORBIDDEN"], [403, "REQUEST_ORIGIN_REJECTED"],
] as const)("maps %s/%s to safe feedback", (status, code) => {
  const error = translateFileError({ code, message: "private diagnostic", details: [{ field: "private", code: "secret" }] }, status);
  expect(error).toMatchObject({ code, status });
  expect(error?.message).not.toMatch(/private|secret/);
  expect(error?.message.length).toBeGreaterThan(40);
  expect(translateFileError({ code }, 418)).toBeUndefined();
});
it.each([null, "secret", { code: "UNKNOWN", message: "secret" }, { code: "__proto__" }])(
  "ignores unknown error payloads %j", body => { expect(translateFileError(body, 500)).toBeUndefined(); },
);
it("dispatches session expiry for a current 401 only", async () => {
  const { api } = setup(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  const dispatch = vi.spyOn(window, "dispatchEvent");
  await expect(api.getFile(31, signal())).rejects.toMatchObject({ status: 401 });
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "omega:session-required" }));
});
it.each(["read", "upload"] as const)("does not send an already cancelled %s", async method => {
  const { api, fetcher } = setup();
  const controller = new AbortController(); controller.abort();
  await expect(method === "read" ? api.getFile(31, controller.signal) : api.prepareUpload(input()).send(controller.signal))
    .rejects.toMatchObject({ name: "AbortError" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["read", "upload"] as const)("cancels a stalled %s and ignores its late 401", async method => {
  const pending = deferred<Response>();
  const fetcher = vi.fn<typeof fetch>().mockReturnValue(pending.promise);
  const api = createFilesApi({ fetcher });
  const dispatch = vi.spyOn(window, "dispatchEvent");
  const controller = new AbortController();
  const operation = method === "read" ? api.getFile(31, controller.signal) : api.prepareUpload(input()).send(controller.signal);
  const rejected = expect(operation).rejects.toMatchObject({ name: "AbortError" });
  controller.abort(); await rejected;
  pending.resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  await Promise.resolve(); await Promise.resolve();
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(dispatch).not.toHaveBeenCalled();
});
it("bounds an uncooperative upload and keeps the UUID for retry", async () => {
  vi.useFakeTimers();
  const { api, fetcher } = setup();
  fetcher.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(receipt());
  const upload = api.prepareUpload(input());
  const rejected = expect(upload.send(signal())).rejects.toMatchObject({ code: "TIMEOUT" });
  await vi.advanceTimersByTimeAsync(100); await rejected;
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await expect(upload.send(signal())).resolves.toEqual(metadata);
  expect((fetcher.mock.calls[1][1]?.body as FormData).get("uploadId")).toBe(upload.uploadId);
  expect(vi.getTimerCount()).toBe(0);
});
it.each([200, 401])("handles a stalled %s response body without losing a received 401", async status => {
  vi.useFakeTimers();
  const { api } = setup(new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("{")); } }), { status }));
  const dispatch = vi.spyOn(window, "dispatchEvent");
  const rejected = expect(api.getFile(31, signal())).rejects.toMatchObject(status === 401 ? { status: 401 } : { code: "TIMEOUT" });
  await vi.advanceTimersByTimeAsync(100); await rejected;
  expect(dispatch).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  expect(vi.getTimerCount()).toBe(0);
});

it("uses one idempotency identity for concurrent sends of the same upload", async () => {
  const { api, fetcher } = setup(receipt(), receipt());
  const upload = api.prepareUpload(input());
  expect(Object.isFrozen(upload)).toBe(true);
  await expect(Promise.all([upload.send(signal()), upload.send(signal())])).resolves.toEqual([metadata, metadata]);
  expect(fetcher.mock.calls.map(([, init]) => (init?.body as FormData).get("uploadId")))
    .toEqual([upload.uploadId, upload.uploadId]);
});
it("does not expire the session when a received 401 body is explicitly cancelled", async () => {
  const { api } = setup(new Response(new ReadableStream(), { status: 401 }));
  const controller = new AbortController();
  const dispatch = vi.spyOn(window, "dispatchEvent");
  const rejected = expect(api.getFile(31, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  await Promise.resolve(); await Promise.resolve();
  controller.abort(); await rejected;
  expect(dispatch).not.toHaveBeenCalled();
});
