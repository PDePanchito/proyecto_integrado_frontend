import { afterEach, expect, it, vi } from "vitest";
import { createFilesApi } from "./file-api";

const file = { id: 31, kind: "photo", slot: "before", jobId: 7, sheetId: null, contentType: "image/jpeg",
  byteSize: 1024, checksumSha256: "a".repeat(64), uploadedBy: 9, createdAt: "2026-12-10T12:00:00Z", immutableAt: null };
const page = { items: [file], total: 1, limit: 20, offset: 0 };
const signal = () => new AbortController().signal;
function setup(response: Response) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
  return { fetcher, api: createFilesApi({ fetcher, timeoutMs: 20 }) };
}
afterEach(() => vi.restoreAllMocks());
it("lists only the requested job with bounded paging and private transport", async () => {
  const { api, fetcher } = setup(Response.json(page));
  expect(await api.listFiles(7, 0, signal())).toEqual({ items: [file], total: 1 });
  expect(String(fetcher.mock.calls[0][0])).toBe(window.location.origin + "/api/files?jobId=7&limit=20&offset=0");
  expect(fetcher.mock.calls[0][1]).toMatchObject({ cache: "no-store", credentials: "same-origin", redirect: "error" });
});
it.each([0, 20, 2147483647])("accepts an empty page at offset %s", async offset => {
  const { api } = setup(Response.json({ ...page, offset, items: [], total: 0 }));
  expect((await api.listFiles(7, offset, signal())).items).toEqual([]);
});
it.each([
  { total: -1 }, { total: 1.5 }, { total: "1" }, { total: 2 }, { offset: 1 }, { limit: 10 },
  { items: [ { ...file, jobId: 8 } ] }, { items: [file, file], total: 2 }, { items: null },
  { items: [{ ...file, storageKey: "private" }] }, { items: [], total: 1 }, { url: "https://private.example" },
])("rejects malformed, incomplete or out-of-scope pages %j", async changed => {
  const { api } = setup(Response.json({ ...page, ...changed }));
  await expect(api.listFiles(7, 0, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([[-1, 0], [0, 0], [2147483648, 0], [7, -1], [7, 1.5], [7, 2147483648], [7, NaN]])("rejects invalid list parameters %s/%s before HTTP", async (jobId, offset) => {
  const { api, fetcher } = setup(Response.json(page));
  await expect(api.listFiles(jobId, offset, signal())).rejects.toMatchObject({ code: "INVALID_FILE_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});
it("deletes with the exact JSON body and mutation marker", async () => {
  const { api, fetcher } = setup(new Response(null, { status: 204 }));
  await expect(api.deleteFile(31, signal())).resolves.toBeUndefined();
  expect(String(fetcher.mock.calls[0][0])).toBe(window.location.origin + "/api/files/31");
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "DELETE", body: "{}", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Omega-Request": "1" } });
});
it.each([0, -1, 1.5, 2147483648, NaN])("rejects invalid delete ID %s", async id => {
  const { api, fetcher } = setup(new Response(null, { status: 204 }));
  await expect(api.deleteFile(id, signal())).rejects.toMatchObject({ code: "INVALID_FILE_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([200, 201, 202])("does not claim deletion succeeded for HTTP %s", async status => {
  const { api } = setup(Response.json({}, { status }));
  await expect(api.deleteFile(31, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each(["list", "delete"])("keeps a stalled 401 for %s and emits session expiry", async method => {
  const expired = vi.fn(); window.addEventListener("omega:session-required", expired);
  try {
    const { api } = setup(new Response(new ReadableStream(), { status: 401 }));
    await expect(method === "list" ? api.listFiles(7, 0, signal()) : api.deleteFile(31, signal())).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledOnce();
  } finally { window.removeEventListener("omega:session-required", expired); }
});
it.each(["list", "delete"])("suppresses late %s replies after cancellation", async method => {
  let resolve!: (response: Response) => void;
  const api = createFilesApi({ fetcher: () => new Promise(done => { resolve = done; }) });
  const controller = new AbortController();
  const pending = method === "list" ? api.listFiles(7, 0, controller.signal) : api.deleteFile(31, controller.signal);
  controller.abort(); resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});
