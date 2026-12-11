import { expect, it, vi } from "vitest";
import { createSheetsApi } from "./sheet-api";
import { decodeCorrection, decodeHistoryVersion } from "./sheet-history-data";
import { approvedSheetFixture, correctedSheetFixture } from "./testing/sheet-fixtures";
import type { SheetScope } from "./sheet";

const scope: SheetScope = { jobId: 7, userId: 9, role: "technician" };
const signal = () => new AbortController().signal;
const response = () => Response.json(correctedSheetFixture(), { status: 201, headers: { Location: "/api/service-sheets/71/versions/502" } });
it("preserves the original and validates a linked draft with copied work and new evidence requirements", () => {
  const original = approvedSheetFixture(), before = structuredClone(original), corrected = correctedSheetFixture(original);
  expect(decodeCorrection(corrected, scope, original)).toEqual(corrected); expect(original).toEqual(before);
  expect(decodeHistoryVersion(original.currentVersion, corrected, 501)).toEqual(original.currentVersion);
});
it.each(["management", "supervisor", "technician"] as const)("reads protected historical versions as %s with same-origin transport", async role => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(approvedSheetFixture().currentVersion));
  await createSheetsApi({ fetcher }).history({ ...scope, role }, correctedSheetFixture(), 501, signal());
  expect(String(fetcher.mock.calls[0][0])).toBe(window.location.origin + "/api/service-sheets/71/versions/501");
  expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store" });
});
it.each([0, -1, 2147483648, 1.5, 999, NaN])("rejects unknown or invalid history ID %s before requesting", async id => {
  const fetcher = vi.fn(); await expect(createSheetsApi({ fetcher }).history(scope, correctedSheetFixture(), id, signal())).rejects.toBeDefined(); expect(fetcher).not.toHaveBeenCalled();
});
it.each([{ id: 999 }, { sheetId: 72 }, { number: 2 }, { replacesVersionId: 500 }, { status: "draft" }, { approvalOrigin: "manual" }, { photoFileIds: [801, 801, 803] }, { secret: true }, { hours: 2 }])("rejects an invalid historical record %j", patch => {
  expect(() => decodeHistoryVersion({ ...approvedSheetFixture().currentVersion, ...patch }, correctedSheetFixture(), 501)).toThrow();
});
it("rejects history approved after its successor was created", () => {
  const value = approvedSheetFixture().currentVersion;
  value.approvedAt = value.submittedAt = value.updatedAt = "2026-12-11T12:21:00Z";
  expect(() => decodeHistoryVersion(value, correctedSheetFixture(), 501)).toThrow();
});
it.each(["management", "supervisor", "finance", "warehouse", "reader"] as const)("cannot prepare a %s correction", role => {
  expect(() => createSheetsApi().prepareCorrection({ ...scope, role }, approvedSheetFixture())).toThrow();
});
it("rejects a current draft and another author before creating a key", () => {
  expect(() => createSheetsApi().prepareCorrection(scope, correctedSheetFixture())).toThrow();
  expect(() => createSheetsApi().prepareCorrection({ ...scope, userId: 99 }, approvedSheetFixture())).toThrow();
});
it("captures the original revision and replays the same correction key/body", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => response()), original = approvedSheetFixture(), captured = { ...scope };
  const attempt = createSheetsApi({ fetcher }).prepareCorrection(captured, original); original.version = 99; captured.jobId = 99;
  await attempt.send(signal()); await attempt.send(signal()); const calls = fetcher.mock.calls;
  expect(String(calls[0][0])).toBe(window.location.origin + "/api/service-sheets/71/corrections");
  expect(calls[0][1]?.body).toBe('{"expectedVersion":2}'); expect(calls[0][1]?.method).toBe("POST");
  expect(new Headers(calls[0][1]?.headers).get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
  expect(calls[1][1]?.body).toBe(calls[0][1]?.body); expect(calls[1][1]?.headers).toEqual(calls[0][1]?.headers);
});
it.each([{ version: 2 }, { version: 4 }, { id: 72 }, { jobId: 8 }, { versionIds: [502] }, { createdAt: "2026-12-11T11:00:00Z" }, { updatedAt: "2026-12-11T12:20:00.987655Z" }])("rejects an inconsistent correction envelope %j", patch => {
  expect(() => decodeCorrection({ ...correctedSheetFixture(), ...patch }, scope, approvedSheetFixture())).toThrow();
});
it.each([{ id: 501 }, { number: 3 }, { replacesVersionId: null }, { description: "Changed" }, { hours: "2.000" }, { answers: [] }, { materials: [{ itemId: 5, quantity: "1.000", unit: "UN" }] }, { photoFileIds: [801] }, { signatureFileId: 804 }, { approvedAt: "2026-12-11T12:20:00Z" }, { serviceTypeId: "other" }, { checklistVersion: 2 }, { createdAt: "2026-12-11T12:19:00Z" }])("rejects changed copied data or reused evidence %j", patch => {
  const value = correctedSheetFixture(); Object.assign(value.currentVersion, patch);
  expect(() => decodeCorrection(value, scope, approvedSheetFixture())).toThrow();
});
it.each(["missing-location", "wrong-location", "wrong-status"])("does not accept correction success with %s", async mode => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(correctedSheetFixture(), { status: mode === "wrong-status" ? 200 : 201,
    headers: mode === "missing-location" ? {} : { Location: mode === "wrong-location" ? "/api/service-sheets/71/versions/999" : "/api/service-sheets/71/versions/502" } }));
  await expect(createSheetsApi({ fetcher }).prepareCorrection(scope, approvedSheetFixture()).send(signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("maps an already current draft to required readback without showing raw diagnostics", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ code: "SHEET_NOT_APPROVED", message: "secret" }, { status: 409 }));
  await expect(createSheetsApi({ fetcher }).prepareCorrection(scope, approvedSheetFixture()).send(signal())).rejects.toMatchObject({ recovery: "reload", message: expect.stringContaining("Ya existe un borrador") });
});
it.each(["finance", "warehouse", "reader"] as const)("rejects excluded %s history access without a request", role => {
  const fetcher = vi.fn(); expect(() => createSheetsApi({ fetcher }).history({ ...scope, role }, correctedSheetFixture(), 501, signal())).toThrow(); expect(fetcher).not.toHaveBeenCalled();
});
it.each(["cancel", "timeout", "401"])("handles correction %s without accepting a stale result", async mode => {
  let finish!: (value: Response) => void; const expired = vi.fn(); window.addEventListener("omega:session-required", expired);
  try {
    const api = createSheetsApi({ timeoutMs: 10, fetcher: () => new Promise(resolve => { finish = resolve; }) });
    const controller = new AbortController(), pending = api.prepareCorrection(scope, approvedSheetFixture()).send(controller.signal), failed = expect(pending).rejects.toBeDefined();
    if (mode === "cancel") controller.abort();
    if (mode !== "timeout") finish(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
    await failed; expect(expired).toHaveBeenCalledTimes(mode === "401" ? 1 : 0);
  } finally { window.removeEventListener("omega:session-required", expired); }
});
