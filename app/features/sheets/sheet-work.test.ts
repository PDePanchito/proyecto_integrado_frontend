import { expect, it, vi } from "vitest";
import { createSheetsApi, sheetFeedback } from "./sheet-api";
import { decodeSheetOptions } from "./sheet-options";
import { sheetWork, workPatch } from "./sheet-work";
import { sheetFixture } from "./testing/sheet-fixtures";
import { sheetOptionsFixture } from "./testing/sheet-options-fixture";

const scope = { jobId: 7, userId: 9, role: "technician" as const };
const signal = () => new AbortController().signal;
it("requests only the scoped projection and encodes literal search and pagination", async () => {
  const value = sheetOptionsFixture(); value.materials = { items: [], total: 0, limit: 20, offset: 20 };
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(value));
  expect(await createSheetsApi({ fetcher }).options(scope, "  % &_  ", 20, signal())).toEqual(value);
  const [url, init] = fetcher.mock.calls[0];
  expect(new URL(String(url)).pathname).toBe("/api/service-sheet-options");
  expect(new URL(String(url)).searchParams.get("q")).toBe("% &_");
  expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
});
it.each([[-1, ""], [1.5, ""], [2147483648, ""], [0, "x".repeat(101)]])("rejects invalid options query %s", async (offset, q) => {
  const fetcher = vi.fn<typeof fetch>();
  await expect(createSheetsApi({ fetcher }).options(scope, String(q), Number(offset), signal())).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(["finance", "warehouse", "reader"] as const)("denies options to %s before HTTP", async role => {
  const fetcher = vi.fn<typeof fetch>();
  await expect(createSheetsApi({ fetcher }).options({ ...scope, role }, "", 0, signal())).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(fetcher).not.toHaveBeenCalled();
});
it.each([
  { catalogVersion: 0 }, { units: ["UN"] }, { units: ["UN", "UN"] }, { units: ["UN", "M", "KG"] },
  { serviceTypes: [...sheetOptionsFixture().serviceTypes, sheetOptionsFixture().serviceTypes[0]] },
  { serviceTypes: [{ ...sheetOptionsFixture().serviceTypes[0], enabledInProduction: "true" }] },
  { serviceTypes: [{ ...sheetOptionsFixture().serviceTypes[0], checklist: [{ id: "a", label: "A", required: true }, { id: "a", label: "B", required: false }] }] },
  { materials: { items: [], total: 1, limit: 20, offset: 0 } }, { secret: "private" },
  { materials: { items: [{ ...sheetOptionsFixture().materials.items[0], stock: "100" }], total: 1, limit: 20, offset: 0 } },
])("rejects invalid or overexposed options %j", patch => {
  expect(() => decodeSheetOptions({ ...sheetOptionsFixture(), ...patch }, 0)).toThrow();
});
it.each(["0", "0.000", "-1", "+1", "1e3", "1,5", ".1", "1.", "1.0001", "1000000000000000", "NaN", ""])("rejects material quantity %s", quantity => {
  const original = sheetFixture().currentVersion;
  expect(() => workPatch(original, { ...sheetWork(original), materials: [{ itemId: 101, unit: "UN", quantity }] })).toThrow(/cantidades/);
});
it("normalizes and sorts exact material quantities without imposing an integer-only unit rule", () => {
  const original = sheetFixture().currentVersion;
  expect(workPatch(original, { ...sheetWork(original), materials: [{ itemId: 102, unit: "M", quantity: "999999999999999.999" },
    { itemId: 101, unit: "UN", quantity: "000.001" }] })).toEqual({ materials: [
    { itemId: 101, unit: "UN", quantity: "0.001" }, { itemId: 102, unit: "M", quantity: "999999999999999.999" }] });
});
it("rejects duplicate material IDs", () => {
  const original = sheetFixture().currentVersion, line = { itemId: 101, unit: "UN" as const, quantity: "1" };
  expect(() => workPatch(original, { ...sheetWork(original), materials: [line, line] })).toThrow(/una vez/);
});
it.each([
  { serviceTypeId: "disabled-service", checklistVersion: 1, answers: [] },
  { serviceTypeId: "unknown", checklistVersion: 1, answers: [] },
  { serviceTypeId: "demo-service", checklistVersion: 2, answers: [] },
  { serviceTypeId: "demo-service", checklistVersion: null, answers: [] },
  { serviceTypeId: null, checklistVersion: null, answers: [{ itemId: "safety", checked: true }] },
  { serviceTypeId: "demo-service", checklistVersion: 1, answers: [{ itemId: "unknown", checked: true }] },
  { serviceTypeId: "demo-service", checklistVersion: 1, answers: [{ itemId: "safety", checked: true }, { itemId: "safety", checked: false }] },
])("rejects unavailable or inconsistent checklists %j", patch => {
  const original = sheetFixture().currentVersion;
  expect(() => workPatch(original, { ...sheetWork(original), ...patch }, sheetOptionsFixture())).toThrow(/checklist/);
});
it("allows incomplete answers and clearing the pair with explicit empty answers", () => {
  const original = sheetFixture().currentVersion;
  const work = { ...sheetWork(original), serviceTypeId: "demo-service", checklistVersion: 1, answers: [{ itemId: "safety", checked: false }] };
  expect(workPatch(original, work, sheetOptionsFixture())).toMatchObject({ answers: work.answers });
  expect(workPatch({ ...original, ...work }, sheetWork(original))).toEqual({ serviceTypeId: null, checklistVersion: null, answers: [] });
});
it("preserves historical unknown definitions and material lines when unchanged", () => {
  const original = sheetFixture().currentVersion;
  Object.assign(original, { serviceTypeId: "historical", checklistVersion: 9, answers: [{ itemId: "old", checked: true }],
    materials: [{ itemId: 999, unit: "M", quantity: "2.000" }] });
  expect(workPatch(original, sheetWork(original), sheetOptionsFixture())).toEqual({});
});
it("saves one atomic PATCH, preserves evidence, and checks the entire work receipt", async () => {
  const current = sheetFixture(); current.currentVersion.photoFileIds = [8]; current.currentVersion.signatureFileId = 9;
  const work = { ...sheetWork(current.currentVersion), serviceTypeId: "demo-service", checklistVersion: 1,
    answers: [{ itemId: "safety", checked: false }], materials: [{ itemId: 101, unit: "UN" as const, quantity: "0.001" }] };
  const saved = { ...current, version: 2, currentVersion: { ...current.currentVersion, ...work, description: "Trabajo", hours: "0.000" } };
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(saved)), api = createSheetsApi({ fetcher });
  expect(await api.updateDraft(scope, current, "Trabajo", "0", work, sheetOptionsFixture(), signal())).toEqual(saved);
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ expectedVersion: 1, description: "Trabajo", hours: "0.000", ...work });
  saved.currentVersion.answers = [{ itemId: "safety", checked: true }];
  await expect(api.updateDraft(scope, current, "Trabajo", "0", work, sheetOptionsFixture(), signal())).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
});
it("skips normalized no-ops and clears all material lines explicitly", async () => {
  const current = sheetFixture(); current.currentVersion.materials = [{ itemId: 101, unit: "M", quantity: "1.000" }];
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ...current, version: 2, currentVersion: { ...current.currentVersion, materials: [] } }));
  const api = createSheetsApi({ fetcher }), work = sheetWork(current.currentVersion); work.materials[0].quantity = "0001";
  await api.updateDraft(scope, current, "", "", work, undefined, signal()); expect(fetcher).not.toHaveBeenCalled();
  await api.updateDraft(scope, current, "", "", { ...work, materials: [] }, undefined, signal());
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).materials).toEqual([]);
});
it("provides actionable input feedback without classifying it as an uncertain write", () => {
  try { workPatch(sheetFixture().currentVersion, { ...sheetWork(sheetFixture().currentVersion), materials: [{ itemId: 101, unit: "M", quantity: "0" }] }); }
  catch (error) { expect(sheetFeedback(error, true)).toMatchObject({ recovery: "input", message: expect.stringContaining("mayores que cero") }); }
});
