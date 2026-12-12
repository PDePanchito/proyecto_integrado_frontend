import { afterEach, expect, it, vi } from "vitest";
import type { StoredFile } from "../files/file";
import { createSheetsApi, sheetFeedback } from "./sheet-api";
import { evidencePatch } from "./sheet-evidence";
import type { ServiceSheet, SheetScope } from "./sheet";
import { sheetFixture } from "./testing/sheet-fixtures";

const scope: SheetScope = { jobId: 7, userId: 9, role: "technician" };
const signal = () => new AbortController().signal;
function photo(id = 801): StoredFile {
  return { id, jobId: 7, sheetId: null, kind: "photo", slot: "before", contentType: "image/jpeg", byteSize: 1024,
    checksumSha256: "a".repeat(64), uploadedBy: 9, createdAt: "2026-12-11T12:01:00Z", immutableAt: null };
}
function signature(): StoredFile { return { ...photo(804), kind: "signature", slot: "signature", contentType: "image/png" }; }
function updated(photos = [801], signatureFileId: number | null = null) {
  const value = sheetFixture(); value.version = 2; value.updatedAt = "2026-12-11T12:02:00.654321Z";
  Object.assign(value.currentVersion, { photoFileIds: photos, signatureFileId, updatedAt: value.updatedAt }); return value;
}
function setup(response: () => Response = () => Response.json(updated())) {
  const fetcher = vi.fn<typeof fetch>(async () => response());
  return { fetcher, api: createSheetsApi({ fetcher, timeoutMs: 50 }) };
}
afterEach(() => vi.useRealTimers());

it("PATCHes only stored IDs with the logical revision, preserving unrelated fields and microseconds", async () => {
  const current = sheetFixture(), next = updated([801, 802, 803], 804);
  current.version = 8; next.version = 9;
  for (const value of [current, next]) Object.assign(value.currentVersion, { description: "Trabajo", hours: "2.500",
    materials: [{ itemId: 102, unit: "M", quantity: "1.001" }] });
  const photos = [photo(803), photo(801), photo(802)]; const signed = signature();
  const { api, fetcher } = setup(() => Response.json(next));
  expect(await api.updateEvidence(scope, current, { photos, signature: signed }, signal())).toEqual(next);
  const [url, init] = fetcher.mock.calls[0];
  expect(String(url)).toBe(`${window.location.origin}/api/service-sheets/71`);
  expect(init).toMatchObject({ method: "PATCH", credentials: "same-origin", cache: "no-store", redirect: "error" });
  expect(JSON.parse(init!.body as string)).toEqual({ expectedVersion: 8, photoFileIds: [801, 802, 803], signatureFileId: 804 });
  expect(new Headers(init!.headers).get("X-Omega-Request")).toBe("1");
  expect(new Headers(init!.headers).has("Idempotency-Key")).toBe(false);
  expect(photos.map(file => file.sheetId)).toEqual([null, null, null]);
  expect(current.currentVersion.photoFileIds).toEqual([]);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it.each([0, 1, 2, 3, 4])("allows incomplete or complete draft selections with %s photos", async count => {
  const photos = Array.from({ length: count }, (_, i) => photo(801 + i));
  const current = sheetFixture(); current.currentVersion.photoFileIds = [999];
  const { api } = setup(() => Response.json(updated(photos.map(file => file.id))));
  expect((await api.updateEvidence(scope, current, { photos, signature: null }, signal())).currentVersion.status).toBe("draft");
});
it("clears selections without deleting or detaching files", async () => {
  const current = sheetFixture(); Object.assign(current.currentVersion, { photoFileIds: [801], signatureFileId: 804 });
  const { api, fetcher } = setup(() => Response.json(updated([])));
  await api.updateEvidence(scope, current, { photos: [], signature: null }, signal());
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ expectedVersion: 1, photoFileIds: [], signatureFileId: null });
});
it.each([null, 501])("accepts an unbound file or a file bound to version %s", sheetId => {
  expect(evidencePatch(sheetFixture(), { photos: [{ ...photo(), sheetId }], signature: null })).toEqual({ photoFileIds: [801], signatureFileId: null });
});
it.each([
  { sheetId: 71 }, { sheetId: 500 }, { sheetId: 502 }, { jobId: 8 }, { jobId: null }, { uploadedBy: 10 },
  { sheetId: 501, immutableAt: "2026-12-11T12:02:00Z" }, { kind: "document", slot: "document", contentType: "application/pdf" },
  { kind: "signature", slot: "signature", contentType: "image/png" }, { id: 0 }, { id: 2147483648 }, { id: 1.5 },
  { byteSize: 0 }, { checksumSha256: "invalid" }, { contentType: "application/pdf" },
])("rejects ineligible or malformed photo metadata %j before HTTP", patch => {
  const { api, fetcher } = setup();
  expect(() => api.updateEvidence(scope, sheetFixture(), { photos: [{ ...photo(), ...patch } as StoredFile], signature: null }, signal())).toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["image/png", "image/webp"] as const)("accepts stored signatures of type %s", contentType => {
  expect(evidencePatch(sheetFixture(), { photos: [], signature: { ...signature(), contentType } }).signatureFileId).toBe(804);
});
it.each([
  { contentType: "image/jpeg" }, { kind: "photo", slot: "after" }, { sheetId: 500 }, { jobId: 8 }, { uploadedBy: 10 },
  { sheetId: 501, immutableAt: "2026-12-11T12:02:00Z" },
])("rejects ineligible signature metadata %j", patch => {
  expect(() => evidencePatch(sheetFixture(), { photos: [], signature: { ...signature(), ...patch } as StoredFile })).toThrow();
});
it("rejects duplicate photo IDs and photo/signature ID collisions", () => {
  expect(() => evidencePatch(sheetFixture(), { photos: [photo(), photo()], signature: null })).toThrow(/solo una vez/);
  expect(() => evidencePatch(sheetFixture(), { photos: [photo(804)], signature: signature() })).toThrow(/solo una vez/);
});
it("does not send a no-op and does not mutate caller-owned arrays", async () => {
  const current = sheetFixture(); current.currentVersion.photoFileIds = [801];
  const { api, fetcher } = setup();
  expect(await api.updateEvidence(scope, current, { photos: [photo()], signature: null }, signal())).toEqual(current);
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["management", "supervisor", "finance", "warehouse", "reader"] as const)("rejects evidence writes by %s", role => {
  const { api, fetcher } = setup();
  expect(() => api.updateEvidence({ ...scope, role }, sheetFixture(), { photos: [photo()], signature: null }, signal())).toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
it("rejects another author's draft and an approved version", async () => {
  const { api, fetcher } = setup(); const current = sheetFixture();
  current.author.id = 10;
  expect(() => api.updateEvidence(scope, current, { photos: [], signature: null }, signal())).toThrow();
  current.author.id = 9;
  Object.assign(current.currentVersion, { status: "approved", serviceTypeId: "historical", checklistVersion: 1,
    description: "Trabajo", hours: "1.000", photoFileIds: [801, 802, 803], signatureFileId: 804,
    submittedAt: current.updatedAt, approvedAt: current.updatedAt, approvalOrigin: "automatic" });
  await expect(api.updateEvidence(scope, current, { photos: [], signature: null }, signal())).rejects.toMatchObject({ code: "SHEET_IMMUTABLE" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  (s: ServiceSheet) => { s.version = 1; }, (s: ServiceSheet) => { s.jobId = 8; },
  (s: ServiceSheet) => { s.currentVersion.photoFileIds = []; }, (s: ServiceSheet) => { s.currentVersion.signatureFileId = 804; },
  (s: ServiceSheet) => { s.currentVersion.description = "Unexpected"; },
  (s: ServiceSheet) => { s.currentVersion.hours = "9.000"; },
  (s: ServiceSheet) => { s.currentVersion.materials = [{ itemId: 1, unit: "UN", quantity: "1.000" }]; },
  (s: ServiceSheet) => { s.currentVersion.id = 502; },
  (s: ServiceSheet) => { s.currentVersion.updatedAt = "2026-12-11T12:02:00.654320Z"; },
])("rejects inconsistent receipts without reporting a confirmed save %#", async change => {
  const next = updated(); change(next); const { api } = setup(() => Response.json(next));
  await expect(api.updateEvidence(scope, sheetFixture(), { photos: [photo()], signature: null }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([201, 202, 204])("rejects unexpected successful status %s", async status => {
  const { api } = setup(() => status === 204 ? new Response(null, { status }) : Response.json(updated(), { status }));
  await expect(api.updateEvidence(scope, sheetFixture(), { photos: [photo()], signature: null }, signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([[400, "VALIDATION_FAILED", "input"], [403, "FORBIDDEN", "terminal"], [404, "NOT_FOUND", "terminal"],
  [409, "VERSION_CONFLICT", "reload"], [409, "FILE_IMMUTABLE", "reload"], [409, "JOB_CLOSED", "reload"]] as const)("handles %s %s without automatic retry", async (status, code, recovery) => {
  const { api, fetcher } = setup(() => Response.json({ code, secret: "private diagnostic" }, { status }));
  const error = await api.updateEvidence(scope, sheetFixture(), { photos: [photo()], signature: null }, signal()).catch(error => error);
  expect(sheetFeedback(error, true)).toMatchObject({ recovery });
  expect(sheetFeedback(error, true).message).not.toContain("private diagnostic"); expect(fetcher).toHaveBeenCalledTimes(1);
});
it("requires reload after an uncertain PATCH and never retries automatically", async () => {
  const { api, fetcher } = setup(); fetcher.mockRejectedValueOnce(new TypeError("lost response"));
  const error = await api.updateEvidence(scope, sheetFixture(), { photos: [photo()], signature: null }, signal()).catch(error => error);
  expect(sheetFeedback(error, true).recovery).toBe("reload"); expect(fetcher).toHaveBeenCalledTimes(1);
});
it.each([false, true])("handles late 401 with cancellation=%s", async cancel => {
  const { api, fetcher } = setup(); const controller = new AbortController();
  let finish!: (response: Response) => void;
  fetcher.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const expired = vi.fn(); window.addEventListener("omega:session-required", expired);
  try {
    const pending = api.updateEvidence(scope, sheetFixture(), { photos: [photo()], signature: null }, controller.signal).catch(error => error);
    if (cancel) controller.abort();
    finish(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
    await pending;
    expect(expired).toHaveBeenCalledTimes(cancel ? 0 : 1);
  } finally { window.removeEventListener("omega:session-required", expired); }
});
it("rejects cancellation before even a no-op update", () => {
  const { api, fetcher } = setup(); const controller = new AbortController(); controller.abort();
  expect(() => api.updateEvidence(scope, sheetFixture(), { photos: [], signature: null }, controller.signal)).toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});


it("treats reordering the same photo set as a no-op, matching backend normalization", async () => {
  const current = sheetFixture(); current.currentVersion.photoFileIds = [801, 802, 803];
  const photos = [photo(803), photo(801), photo(802)]; const { api, fetcher } = setup();
  expect(await api.updateEvidence(scope, current, { photos, signature: null }, signal())).toEqual(current);
  expect(photos.map(file => file.id)).toEqual([803, 801, 802]); expect(fetcher).not.toHaveBeenCalled();
});
it("binds correction evidence to its current version and rejects the predecessor", () => {
  const current = sheetFixture(); current.version = 4; current.currentVersionId = 502; current.versionIds = [501, 502];
  Object.assign(current.currentVersion, { id: 502, number: 2, replacesVersionId: 501 });
  expect(evidencePatch(current, { photos: [{ ...photo(), sheetId: 502 }], signature: null }).photoFileIds).toEqual([801]);
  expect(() => evidencePatch(current, { photos: [{ ...photo(), sheetId: 501 }], signature: null })).toThrow();
});
