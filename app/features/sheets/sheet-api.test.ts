import { afterEach, expect, it, vi } from "vitest";
import { createSheetsApi, sheetBasics, sheetFeedback } from "./sheet-api";
import { decodeSheet, type SheetScope } from "./sheet";
import { sheetFixture, summaryFixture } from "./testing/sheet-fixtures";

const scope: SheetScope = { jobId: 7, userId: 9, role: "technician" };
const signal = () => new AbortController().signal;
function setup(response: () => Response = () => Response.json(sheetFixture())) {
  const fetcher = vi.fn<typeof fetch>(async () => response());
  return { api: createSheetsApi({ fetcher, timeoutMs: 50 }), fetcher };
}
function receipt() { return Response.json(sheetFixture(), { status: 201, headers: { Location: "/api/service-sheets/71" } }); }
afterEach(() => vi.useRealTimers());

it("reads a scoped sheet through private bounded transport and preserves microseconds", async () => {
  const { api, fetcher } = setup();
  const result = await api.get(scope, 71, signal());
  expect(result).toEqual(sheetFixture());
  expect(result.updatedAt).toBe("2026-12-11T12:00:00.123456Z");
  expect(String(fetcher.mock.calls[0][0])).toBe(`${window.location.origin}/api/service-sheets/71`);
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" });
});
it.each(["management", "supervisor"] as const)("accepts authorized %s reads of another author's sheet", async role => {
  expect(await setup().api.get({ ...scope, userId: 12, role }, 71, signal())).toMatchObject({ id: 71 });
});
it.each(["finance", "warehouse", "reader"] as const)("rejects excluded %s reads before HTTP", async role => {
  const { api, fetcher } = setup();
  await expect(api.get({ ...scope, role }, 71, signal())).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([0, -1, 1.5, 2147483648, NaN, Infinity])("rejects invalid sheet id %s locally", async id => {
  const { api, fetcher } = setup(); await expect(api.get(scope, id, signal())).rejects.toMatchObject({ code: "INVALID_ID" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  { id: 72 }, { jobId: 8 }, { author: { id: 10, displayName: "Otra técnica" } }, { version: 0 },
  { version: "1" }, { currentVersionId: 502 }, { versionIds: [] }, { versionIds: [501, 501] },
  { createdAt: "2026-02-30T12:00:00Z" }, { updatedAt: "2026-12-11T12:00:00.123455Z" },
  { author: { id: 9, displayName: "Demo", username: "private" } }, { privateField: "secret" },
])("rejects invalid sheet envelopes %j", async patch => {
  const { api } = setup(() => Response.json({ ...sheetFixture(), ...patch }));
  await expect(api.get(scope, 71, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([
  { id: 502 }, { sheetId: 72 }, { number: 2 }, { replacesVersionId: 500 }, { status: "observed" },
  { serviceTypeId: "real", checklistVersion: null }, { checklistVersion: 1 },
  { answers: [{ itemId: "safety", checked: true }] },
  { hours: 1 }, { hours: "1e3" }, { hours: "01.000" }, { hours: "-1.000" }, { hours: "1.0001" },
  { hours: "1000000000000000.000" }, { photoFileIds: [1, 1] }, { photoFileIds: [0] },
  { photoFileIds: [1], signatureFileId: 1 }, { description: " text " }, { description: "a\tb" },
  { description: "" }, { approvedAt: "2026-12-11T12:00:00Z" }, { approvalOrigin: "automatic" },
  { materials: [{ itemId: 1, unit: "UN", quantity: "0.000" }] },
  { materials: [{ itemId: 1, unit: "KG", quantity: "1.000" }] },
  { materials: [{ itemId: 1, unit: "UN", quantity: "1.000", price: 100 }] },
])("rejects inconsistent current-version fields %j", async patch => {
  const sheet = sheetFixture(); Object.assign(sheet.currentVersion, patch);
  await expect(setup(() => Response.json(sheet)).api.get(scope, 71, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("reads approved originals and correction drafts without conflating their revision and version IDs", () => {
  const sheet = sheetFixture(); sheet.version = 3;
  Object.assign(sheet.currentVersion, { status: "approved", serviceTypeId: "historical-type", checklistVersion: 1,
    hours: "999999999999999.999", description: "Trabajo\nrealizado", photoFileIds: [1, 2, 3], signatureFileId: 4,
    submittedAt: sheet.updatedAt, approvedAt: sheet.updatedAt, approvalOrigin: "automatic" });
  expect(decodeSheet(sheet, scope)).toEqual(sheet);
  sheet.version = 4; sheet.currentVersionId = 503; sheet.versionIds.push(503);
  Object.assign(sheet.currentVersion, { id: 503, number: 2, replacesVersionId: 501, status: "draft",
    photoFileIds: [], signatureFileId: null, submittedAt: null, approvedAt: null, approvalOrigin: null });
  expect(decodeSheet(sheet, scope).currentVersion.number).toBe(2);
});
it.each([0, 20, 2147483647])("reads empty pages including beyond-end offset %s", async offset => {
  const { api, fetcher } = setup(() => Response.json({ items: [], total: 0, limit: 20, offset }));
  expect(await api.list(scope, offset, signal())).toMatchObject({ items: [], total: 0 });
  expect(String(fetcher.mock.calls[0][0])).toContain(`/api/jobs/7/service-sheets?limit=20&offset=${offset}`);
});
it.each([
  { limit: 21 }, { offset: 1 }, { total: -1 }, { total: 0 }, { items: [] },
  { items: [summaryFixture(), summaryFixture()], total: 2 },
  { items: [summaryFixture(), { ...summaryFixture(), id: 72 }], total: 2 },
])("rejects page/count/order mismatches %j", async patch => {
  const { api } = setup(() => Response.json({ items: [summaryFixture()], total: 1, limit: 20, offset: 0, ...patch }));
  await expect(api.list(scope, 0, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("retries creation with the same UUID and captured job, never mutating the selected scope", async () => {
  const { api, fetcher } = setup(receipt); const selected = { ...scope };
  const operation = api.prepareCreate(selected); selected.jobId = 8;
  fetcher.mockRejectedValueOnce(new TypeError("lost response"));
  await expect(operation.send(signal())).rejects.toMatchObject({ code: "NETWORK" });
  await operation.send(signal());
  const calls = fetcher.mock.calls;
  expect(calls).toHaveLength(2);
  expect(String(calls[1][0])).toContain("/jobs/7/service-sheets");
  expect(new Headers(calls[0][1]!.headers).get("Idempotency-Key")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  expect(calls[0][1]!.headers).toEqual(calls[1][1]!.headers);
  expect(calls[1][1]).toMatchObject({ method: "POST", body: "{}", headers: { "Content-Type": "application/json", "X-Omega-Request": "1" } });
});
it.each([undefined, "/api/service-sheets/72", "https://example.org/71"])("rejects creation Location %s", async location => {
  const { api } = setup(() => Response.json(sheetFixture(), { status: 201, headers: location ? { Location: location } : {} }));
  await expect(api.prepareCreate(scope).send(signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("normalizes decimal strings exactly and sends only basics with the logical revision", async () => {
  const current = sheetFixture(), updated = sheetFixture(); updated.version = 2;
  updated.currentVersion.hours = "999999999999999.123"; updated.currentVersion.description = "Trabajo\nrealizado";
  const { api, fetcher } = setup(() => Response.json(updated));
  expect(await api.updateBasics(scope, current, " Trabajo\nrealizado ", "999999999999999.123", signal())).toEqual(updated);
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ expectedVersion: 1, description: "Trabajo\nrealizado", hours: "999999999999999.123" });
  expect(sheetBasics("", "000.1")).toEqual({ description: null, hours: "0.100" });
});
it.each(["-1", "+1", "1e3", "1,5", "1.", ".5", "1.0001", "1000000000000000", "NaN"])("rejects malformed hours %s", value => {
  expect(() => sheetBasics("", value)).toThrow();
});
it("does not send unchanged values or an oversized payload", async () => {
  const { api, fetcher } = setup();
  expect(await api.updateBasics(scope, sheetFixture(), " ", "", signal())).toEqual(sheetFixture());
  await expect(api.updateBasics(scope, sheetFixture(), "é".repeat(60000), "1", signal())).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["management", "supervisor"] as const)("never writes with read-only %s scope", async role => {
  const { api, fetcher } = setup(receipt);
  await expect(api.prepareCreate({ ...scope, role }).send(signal())).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([[403, "FORBIDDEN", "terminal"], [404, "NOT_FOUND", "terminal"], [409, "VERSION_CONFLICT", "reload"],
  [409, "JOB_CLOSED", "reload"], [409, "SHEET_IMMUTABLE", "reload"], [400, "VALIDATION_FAILED", "input"]] as const)("maps %s %s safely", async (status, code, recovery) => {
  const { api } = setup(() => Response.json({ code, message: "SECRET SQL" }, { status }));
  const error = await api.get(scope, 71, signal()).catch(error => error);
  expect(sheetFeedback(error)).toMatchObject({ recovery }); expect(sheetFeedback(error).message).not.toContain("SECRET");
});
it("dispatches a current 401 but suppresses an explicitly cancelled late 401", async () => {
  const listener = vi.fn(); window.addEventListener("omega:session-required", listener);
  try {
    const { api, fetcher } = setup(() => Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
    await expect(api.get(scope, 71, signal())).rejects.toMatchObject({ status: 401 });
    expect(listener).toHaveBeenCalledOnce();
    let resolve!: (value: Response) => void;
    fetcher.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const controller = new AbortController(); const result = api.get(scope, 71, controller.signal);
    controller.abort(); resolve(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
    await expect(result).rejects.toMatchObject({ name: "AbortError" }); expect(listener).toHaveBeenCalledOnce();
  } finally { window.removeEventListener("omega:session-required", listener); }
});
it("bounds a stalled 401 body and still expires the session", async () => {
  vi.useFakeTimers(); const listener = vi.fn(); window.addEventListener("omega:session-required", listener);
  try {
    const { api } = setup(() => new Response(new ReadableStream(), { status: 401 }));
    const check = expect(api.get(scope, 71, signal())).rejects.toMatchObject({ status: 401 });
    await vi.advanceTimersByTimeAsync(50); await check; expect(listener).toHaveBeenCalledOnce();
  } finally { window.removeEventListener("omega:session-required", listener); }
});
it.each(["revision", "hours", "description", "materials", "photos", "createdAt"])("rejects a mismatched saved %s receipt", async changed => {
  const saved = sheetFixture(); saved.version = 2; saved.currentVersion.description = "Trabajo"; saved.currentVersion.hours = "1.000";
  if (changed === "revision") saved.version = 3;
  if (changed === "hours") saved.currentVersion.hours = "2.000";
  if (changed === "description") saved.currentVersion.description = "Otro trabajo";
  if (changed === "materials") saved.currentVersion.materials.push({ itemId: 1, unit: "UN", quantity: "1.000" });
  if (changed === "photos") saved.currentVersion.photoFileIds.push(31);
  if (changed === "createdAt") saved.createdAt = "2026-12-11T11:00:00Z";
  await expect(setup(() => Response.json(saved)).api.updateBasics(scope, sheetFixture(), "Trabajo", "1", signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("does not bypass cancellation or read-only access for unchanged drafts", async () => {
  const { api, fetcher } = setup(); const controller = new AbortController(); controller.abort();
  expect(() => api.updateBasics(scope, sheetFixture(), "", "", controller.signal)).toThrow();
  expect(() => api.updateBasics({ ...scope, role: "management" }, sheetFixture(), "", "", signal())).toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});


it.each(["create", "get", "replay"] as const)("accepts independent initial row timestamps on %s", async action => {
  const sheet = sheetFixture();
  sheet.updatedAt = "2026-12-11T12:00:00.123457Z";
  sheet.currentVersion.createdAt = "2026-12-11T12:00:00.123800Z";
  sheet.currentVersion.updatedAt = "2026-12-11T12:00:00.123801Z";
  const { api, fetcher } = setup(() => Response.json(sheet, action === "get" ? undefined :
    { status: 201, headers: { Location: "/api/service-sheets/71" } }));
  if (action === "get") expect(await api.get(scope, 71, signal())).toEqual(sheet);
  else {
    const operation = api.prepareCreate(scope);
    if (action === "replay") await operation.send(signal());
    expect(await operation.send(signal())).toEqual(sheet);
    if (action === "replay") expect(fetcher.mock.calls[0][1]!.headers).toEqual(fetcher.mock.calls[1][1]!.headers);
  }
});
it.each(["backwards", "unsynchronized"])("rejects %s mutation timestamps", async kind => {
  const current = sheetFixture(), updated = sheetFixture();
  current.currentVersion.updatedAt = "2026-12-11T12:00:00.123801Z";
  updated.version = 2; updated.currentVersion.description = "Trabajo";
  if (kind === "unsynchronized") updated.currentVersion.updatedAt = "2026-12-11T12:00:01.000000Z";
  await expect(setup(() => Response.json(updated)).api.updateBasics(scope, current, "Trabajo", "", signal()))
    .rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
