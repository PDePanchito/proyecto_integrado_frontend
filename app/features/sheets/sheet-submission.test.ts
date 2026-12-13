import { expect, it, vi } from "vitest";
import { createSheetsApi } from "./sheet-api";
import { submissionIssues, submissionValidation } from "./sheet-submission";
import type { SheetScope } from "./sheet";
import { approvedSheetFixture, readySheetFixture, sheetFixture } from "./testing/sheet-fixtures";
import { sheetOptionsFixture } from "./testing/sheet-options-fixture";

const scope: SheetScope = { jobId: 7, userId: 9, role: "technician" };
const signal = () => new AbortController().signal;
function setup(response = () => Response.json(approvedSheetFixture())) {
  const fetcher = vi.fn<typeof fetch>(async () => response()); return { fetcher, api: createSheetsApi({ fetcher, timeoutMs: 30 }) };
}
it("reports all missing requirements while accepting zero hours and no materials", () => {
  expect(submissionIssues(sheetFixture(), sheetOptionsFixture())).toHaveLength(5);
  expect(submissionIssues(readySheetFixture(), sheetOptionsFixture())).toEqual([]);
  expect(submissionIssues(readySheetFixture())).toEqual(["Espera a que se comprueben las opciones del servicio."]);
});
it.each(["missing", "false", "disabled", "version"])("blocks incomplete checklist %s", mode => {
  const value = readySheetFixture();
  if (mode === "missing") value.currentVersion.answers = [];
  if (mode === "false") value.currentVersion.answers[0].checked = false;
  if (mode === "disabled") value.currentVersion.serviceTypeId = "disabled-service";
  if (mode === "version") value.currentVersion.checklistVersion = 99;
  expect(submissionIssues(value, sheetOptionsFixture())).toHaveLength(1);
});
it.each([
  [0, "Faltan 3 fotos. Guardaste 0 de 3."],
  [1, "Faltan 2 fotos. Guardaste 1 de 3."],
  [2, "Falta 1 foto. Guardaste 2 de 3."],
])("blocks %s stored photos", (count, message) => {
  const value = readySheetFixture(); value.currentVersion.photoFileIds = value.currentVersion.photoFileIds.slice(0, count);
  expect(submissionIssues(value, sheetOptionsFixture())).toEqual([message]);
});
it("freezes revision and scope and replays the same key/body without stock or job writes", async () => {
  const original = readySheetFixture(), captured = { ...scope }, { api, fetcher } = setup();
  const operation = api.prepareSubmit(captured, original); original.version = 99; captured.jobId = 88;
  await operation.send(signal()); await operation.send(signal());
  expect(fetcher).toHaveBeenCalledTimes(2); const first = fetcher.mock.calls[0], second = fetcher.mock.calls[1];
  expect(String(first[0])).toBe(window.location.origin + "/api/service-sheets/71/submit");
  expect(first[1]).toMatchObject({ method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", body: '{"expectedVersion":1}' });
  const headers = new Headers(first[1]?.headers); expect(headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/); expect(headers.get("X-Omega-Request")).toBe("1");
  expect(second[1]?.headers).toEqual(first[1]?.headers); expect(second[1]?.body).toBe(first[1]?.body);
});
it.each(["management", "supervisor", "finance", "warehouse", "reader"] as const)("does not prepare %s submission", role => {
  const { api, fetcher } = setup(); expect(() => api.prepareSubmit({ ...scope, role }, readySheetFixture())).toThrow(); expect(fetcher).not.toHaveBeenCalled();
});
it("does not prepare a new submission for an approved version or another author", () => {
  const { api } = setup(); expect(() => api.prepareSubmit(scope, approvedSheetFixture())).toThrow();
  expect(() => api.prepareSubmit({ ...scope, userId: 10 }, readySheetFixture())).toThrow();
});
it.each([201, 202, 204])("does not treat HTTP %s as approval", async status => {
  const { api } = setup(() => status === 204 ? new Response(null, { status }) : Response.json(approvedSheetFixture(), { status }));
  await expect(api.prepareSubmit(scope, readySheetFixture()).send(signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([
  { version: 1 }, { version: 3 }, { id: 99 }, { jobId: 9 }, { currentVersionId: 999 }, { versionIds: [501, 502] },
  { updatedAt: "2026-12-11T12:10:01Z" }, { createdAt: "2026-12-11T11:00:00Z" }, { secret: "private" },
])("rejects an inconsistent approval envelope %j", async patch => {
  const { api } = setup(() => Response.json({ ...approvedSheetFixture(), ...patch }));
  await expect(api.prepareSubmit(scope, readySheetFixture()).send(signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([
  { description: "Changed" }, { hours: "1.000" }, { photoFileIds: [805, 806, 807] }, { signatureFileId: 808 },
  { answers: [] }, { materials: [{ itemId: 1, unit: "UN", quantity: "1.000" }] }, { serviceTypeId: "other" },
  { checklistVersion: 2 }, { createdAt: "2026-12-11T12:01:00Z" }, { submittedAt: null }, { approvalOrigin: "manual" },
  { approvedAt: "2026-12-11T12:10:00.654322Z" }, { status: "draft" },
])("rejects changed signed payload or lifecycle %j", async patch => {
  const value = approvedSheetFixture(); Object.assign(value.currentVersion, patch); const { api } = setup(() => Response.json(value));
  await expect(api.prepareSubmit(scope, readySheetFixture()).send(signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("rejects an unexpected Location and a timestamp before the saved draft", async () => {
  const { api } = setup(() => Response.json(approvedSheetFixture(), { headers: { Location: "/other" } }));
  await expect(api.prepareSubmit(scope, readySheetFixture()).send(signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  const current = readySheetFixture(); current.updatedAt = current.currentVersion.updatedAt = "2026-12-11T12:11:00Z";
  await expect(setup().api.prepareSubmit(scope, current).send(signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it.each([
  [400, "VALIDATION_FAILED", "input"], [409, "LABOR_RATE_NOT_CONFIGURED", "input"], [409, "VERSION_CONFLICT", "reload"],
  [409, "JOB_CLOSED", "reload"], [409, "IDEMPOTENCY_KEY_REUSED", "reload"], [409, "SHEET_IMMUTABLE", "reload"],
  [503, "STORAGE_UNAVAILABLE", "retry"], [503, "STORAGE_NOT_CONFIGURED", "retry"], [403, "FORBIDDEN", "terminal"], [404, "NOT_FOUND", "terminal"],
] as const)("maps HTTP %s %s safely", async (status, code, recovery) => {
  const { api } = setup(() => Response.json({ code, message: "secret diagnostic" }, { status }));
  await expect(api.prepareSubmit(scope, readySheetFixture()).send(signal())).rejects.toMatchObject({ code, recovery, message: expect.not.stringContaining("secret") });
});
it("maps known validation fields without echoing untrusted paths or values", () => {
  const message = submissionValidation({ details: [{ field: "signatureFileId", code: "REQUIRED" }, { field: "photoFileIds.1", code: "OUT_OF_RANGE" },
    { field: "answers.0.checked", code: "REQUIRED" }, { field: "secret@private", code: "REQUIRED" }, { field: "hours", code: "secret" }] });
  expect(message).toContain("firma"); expect(message).toContain("tres fotos"); expect(message).toContain("checklist"); expect(message).not.toContain("secret");
});
it.each(["cancel", "timeout", "401"])("handles %s without accepting late approval", async mode => {
  let finish!: (response: Response) => void;
  const expired = vi.fn(); window.addEventListener("omega:session-required", expired);
  try {
    const api = createSheetsApi({ fetcher: () => new Promise(resolve => { finish = resolve; }), timeoutMs: 10 });
    const controller = new AbortController(), pending = api.prepareSubmit(scope, readySheetFixture()).send(controller.signal);
    const rejected = expect(pending).rejects.toBeDefined();
    if (mode === "cancel") { controller.abort(); finish(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 })); }
    else if (mode === "401") finish(Response.json({ code: "SESSION_REQUIRED" }, { status: 401 }));
    await rejected; expect(expired).toHaveBeenCalledTimes(mode === "401" ? 1 : 0);
  } finally { window.removeEventListener("omega:session-required", expired); }
});
