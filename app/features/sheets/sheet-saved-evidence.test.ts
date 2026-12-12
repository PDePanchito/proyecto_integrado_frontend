import { afterEach, expect, it, vi } from "vitest";
import { createSheetsApi, sheetFeedback } from "./sheet-api";
import { decodeSavedEvidence } from "./sheet-saved-evidence";
import { sheetFixture } from "./testing/sheet-fixtures";
import type { StoredFile } from "../files/file";
const scope = { jobId: 7, userId: 9, role: "technician" } as const;
const file = (id: number): StoredFile => ({ id, jobId: 7, sheetId: 501, uploadedBy: 9, kind: "photo", slot: "before",
  contentType: "image/jpeg", byteSize: 100, checksumSha256: "a".repeat(64), createdAt: "2026-12-11T12:00:00Z", immutableAt: null });
function fixture() {
  const current = sheetFixture(); current.currentVersion.photoFileIds = [801, 802, 803]; current.currentVersion.signatureFileId = 900;
  const body = { sheetId: 71, versionId: 501, revision: 1, photos: [801, 802, 803].map(file),
    signature: { ...file(900), kind: "signature", slot: "signature", contentType: "image/png" } as StoredFile | null };
  return { current, body };
}
afterEach(() => vi.restoreAllMocks());
it.each(["technician", "management", "supervisor"] as const)("reads all saved evidence for %s in one protected GET", async role => {
  const { current, body } = fixture(), fetcher = vi.fn<typeof fetch>(async () => Response.json(body));
  const result = await createSheetsApi({ fetcher }).savedEvidence({ ...scope, role }, current, new AbortController().signal);
  expect(result).toMatchObject({ revision: 1, photos: body.photos, signature: body.signature, missingPhotoIds: [], missingSignature: false });
  expect(fetcher).toHaveBeenCalledOnce(); expect(String(fetcher.mock.calls[0][0])).toContain("/api/service-sheets/71/versions/501/evidence");
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" });
});
it.each(["finance", "warehouse", "reader"] as const)("rejects %s before requesting metadata", async role => {
  const { current } = fixture(), fetcher = vi.fn();
  await expect(createSheetsApi({ fetcher }).savedEvidence({ ...scope, role }, current, new AbortController().signal)).rejects.toThrow(); expect(fetcher).not.toHaveBeenCalled();
});
it.each(["sheetId", "versionId", "revision", "photos", "signature"])("rejects missing %s", field => {
  const { current, body } = fixture(), changed: Record<string, unknown> = { ...body }; delete changed[field];
  expect(() => decodeSavedEvidence(changed, current)).toThrow();
});
it.each([{ sheetId: 72 }, { versionId: 502 }, { revision: 0 }, { revision: "1" }, { revision: 1.5 }, { revision: 2147483648 },
  { revision: null }, { photos: null }, { photos: {} }, { signature: {} }, { unexpected: true }])("rejects invalid projection %j", patch => {
  const { current, body } = fixture(); expect(() => decodeSavedEvidence({ ...body, ...patch }, current)).toThrow();
});
it.each([{ jobId: 8 }, { jobId: null }, { uploadedBy: 10 }, { sheetId: 71 }, { sheetId: 502 }, { sheetId: null },
  { id: 899 }, { kind: "signature", slot: "signature", contentType: "image/png" }, { kind: "document", slot: "document", contentType: "application/pdf" },
  { byteSize: 0 }, { checksumSha256: "invalid" }, { createdAt: "not a date" }, { immutableAt: "2026-12-11T13:00:00Z" }])("rejects unsafe photo metadata %j", patch => {
  const { current, body } = fixture(); body.photos[0] = { ...body.photos[0], ...patch } as StoredFile;
  expect(() => decodeSavedEvidence(body, current)).toThrow();
});
it.each([{ id: 901 }, { uploadedBy: 10 }, { sheetId: 502 }, { jobId: 8 }, { kind: "photo", slot: "before", contentType: "image/jpeg" }])("rejects unsafe signature metadata %j", patch => {
  const { current, body } = fixture(); body.signature = { ...body.signature!, ...patch } as StoredFile;
  expect(() => decodeSavedEvidence(body, current)).toThrow();
});
it.each(["duplicate", "reverse"])("rejects %s photo order", kind => {
  const { current, body } = fixture(); body.photos = kind === "duplicate" ? [file(801), file(801)] : [file(803), file(801)];
  expect(() => decodeSavedEvidence(body, current)).toThrow();
});
it("returns explicit missing IDs and signature without fabricating metadata", () => {
  const { current, body } = fixture(); body.photos = [file(802)]; body.signature = null;
  expect(decodeSavedEvidence(body, current)).toMatchObject({ photos: [file(802)], signature: null, missingPhotoIds: [801, 803], missingSignature: true });
});
it("accepts an empty draft selection", () => {
  expect(decodeSavedEvidence({ sheetId: 71, versionId: 501, revision: 1, photos: [], signature: null }, sheetFixture()))
    .toEqual({ revision: 1, photos: [], signature: null, missingPhotoIds: [], missingSignature: false });
});
it("requires protected metadata for an approved version", () => {
  const { current, body } = fixture(); current.currentVersion.status = "approved";
  expect(() => decodeSavedEvidence(body, current)).toThrow();
  body.photos.forEach(file => { file.immutableAt = "2026-12-11T13:00:00Z"; }); body.signature!.immutableAt = "2026-12-11T13:00:00Z";
  expect(decodeSavedEvidence(body, current).photos).toHaveLength(3);
});
it.each([2, 3])("requires readback when logical revision is %s, even with changed saved IDs", async revision => {
  const { current, body } = fixture(); body.revision = revision; body.photos = [file(999)];
  const api = createSheetsApi({ fetcher: vi.fn(async () => Response.json(body)) });
  const failure = await api.savedEvidence(scope, current, new AbortController().signal).catch(error => error);
  expect(sheetFeedback(failure).recovery).toBe("reload");
});
it("requires readback when a newer parent encounters an older metadata snapshot", async () => {
  const { current, body } = fixture(); current.version = 2;
  const api = createSheetsApi({ fetcher: vi.fn(async () => Response.json(body)) });
  await expect(api.savedEvidence(scope, current, new AbortController().signal)).rejects.toMatchObject({ recovery: "reload" });
});
it.each([201, 204, 206])("rejects unexpected successful HTTP %s", async status => {
  const { current, body } = fixture(); const api = createSheetsApi({ fetcher: vi.fn(async () => new Response(status === 204 ? null : JSON.stringify(body), { status })) });
  await expect(api.savedEvidence(scope, current, new AbortController().signal)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("does not request a pre-aborted read", async () => {
  const fetcher = vi.fn(), controller = new AbortController(); controller.abort();
  await expect(createSheetsApi({ fetcher }).savedEvidence(scope, sheetFixture(), controller.signal)).rejects.toThrow(); expect(fetcher).not.toHaveBeenCalled();
});
