import { expect, it } from "vitest";
import {
  isBusinessDate, normalizeIdempotencyKey, validateCreateJob, validateJobAssignments, validateSearch, validateUpdateJob,
} from "./job-validation";

const draft = {
  jobCode: "OBR-001", name: "Obra", location: "Chillán", clientId: 41,
  supervisorId: 51, startDate: "2024-02-29", endDate: "2024-04-30",
};

it.each([
  ["name", 1, true], ["name", 200, true], ["name", 201, false],
  ["location", 1, true], ["location", 500, true], ["location", 501, false],
  ["description", 1, true], ["description", 500, true], ["description", 501, false],
] as const)("validates %s at %s characters after trim", (field, length, valid) => {
  const text = "á".repeat(length);
  for (const validation of [
    validateCreateJob({ ...draft, [field]: ` ${text} ` }),
    validateUpdateJob({ version: 1, [field]: ` ${text} ` }),
  ]) {
    expect(validation).toMatchObject(valid ? { value: { [field]: text } } : { errors: { [field]: "OUT_OF_RANGE" } });
  }
});

it.each(["", "  ", null])("requires populated name and location and clears description for %j", blank => {
  const fields = { name: blank, location: blank };
  expect(validateCreateJob({ ...draft, ...fields })).toEqual({ errors: { name: "REQUIRED", location: "REQUIRED" } });
  expect(validateUpdateJob({ version: 1, ...fields })).toEqual({ errors: { name: "REQUIRED", location: "REQUIRED" } });
  expect(validateCreateJob({ ...draft, description: blank })).toEqual({ value: { ...draft, description: null } });
  expect(validateUpdateJob({ version: 1, description: blank })).toEqual({ value: { version: 1, description: null } });
});

it("preserves omitted fields and requires a metadata edit", () => {
  expect(validateCreateJob(draft)).toEqual({ value: draft });
  expect(validateUpdateJob({ version: 1, name: "  Obra nueva " })).toEqual({ value: { version: 1, name: "Obra nueva" } });
  expect(validateUpdateJob({ version: 1 })).toEqual({ errors: { body: "REQUIRED" } });
});

it.each([1, 100, 101])("validates search at %s characters", length => {
  const q = "ñ".repeat(length);
  expect(validateSearch(` ${q} `)).toEqual(length <= 100 ? { value: q } : { errors: { "query.q": "OUT_OF_RANGE" } });
});

it("rejects blank searches and embedded control characters", () => {
  expect(validateSearch(" ")).toEqual({ errors: { "query.q": "REQUIRED" } });
  expect(validateSearch("Obra\u0000sur")).toEqual({ errors: { "query.q": "INVALID_FORMAT" } });
  expect(validateCreateJob({ ...draft, name: "Obra\nSur", location: "A\tB", description: "A\u0085B" }))
    .toEqual({ errors: { name: "INVALID_FORMAT", location: "INVALID_FORMAT", description: "INVALID_FORMAT" } });
});

it.each(["A", "5", "O" + "B".repeat(39), "  OBR_01-A  "])("accepts the exact code grammar for %j", jobCode => {
  expect(validateCreateJob({ ...draft, jobCode })).toEqual({ value: { ...draft, jobCode: jobCode.trim() } });
});

it.each(["O" + "B".repeat(40), "oBR-001", "-OBR", "_OBR", "OBR 001", "OBR.001"])("rejects code %j", jobCode => {
  expect(validateCreateJob({ ...draft, jobCode })).toEqual({ errors: { jobCode: "INVALID_FORMAT" } });
});

it.each([
  ["2024-02-29", true], ["2023-02-29", false], ["1900-02-29", false], ["2000-02-29", true],
  ["0001-01-01", true], ["9999-12-31", true], ["0000-01-01", false], ["2024-04-31", false],
  ["2024-2-29", false], ["2024-01-00", false], ["2024-13-01", false], ["2024-02-29T00:00:00Z", false],
] as const)("validates Gregorian date %s as %s", (date, valid) => {
  expect(isBusinessDate(date)).toBe(valid);
  const input = { ...draft, startDate: date, endDate: date };
  expect(validateCreateJob(input)).toEqual(valid ? { value: input }
    : { errors: { startDate: "INVALID_FORMAT", endDate: "INVALID_FORMAT" } });
});

it("accepts equal dates and rejects a reversed interval", () => {
  const equal = { ...draft, endDate: draft.startDate };
  expect(validateCreateJob(equal)).toEqual({ value: equal });
  expect(validateCreateJob({ ...draft, endDate: "2024-02-28" })).toEqual({ errors: { endDate: "OUT_OF_RANGE" } });
  const patch = { version: 1, startDate: draft.startDate, endDate: draft.startDate };
  expect(validateUpdateJob(patch)).toEqual({ value: patch });
  expect(validateUpdateJob({ ...patch, endDate: "2024-02-28" })).toEqual({ errors: { endDate: "OUT_OF_RANGE" } });
});

it("requires the stored counterpart for a one-date patch and validates the merged interval", () => {
  const startPatch = { version: 1, startDate: "2024-04-30" };
  const endPatch = { version: 1, endDate: "2024-02-29" };
  expect(validateUpdateJob(startPatch)).toEqual({ errors: { endDate: "REQUIRED" } });
  expect(validateUpdateJob(endPatch)).toEqual({ errors: { startDate: "REQUIRED" } });
  expect(validateUpdateJob(endPatch, { ...draft, startDate: "2023-02-29" })).toEqual({ errors: { startDate: "INVALID_FORMAT" } });
  expect(validateUpdateJob(startPatch, draft)).toEqual({ value: startPatch });
  expect(validateUpdateJob(endPatch, draft)).toEqual({ value: endPatch });
  expect(validateUpdateJob({ ...startPatch, startDate: "2024-05-01" }, draft)).toEqual({ errors: { endDate: "OUT_OF_RANGE" } });
  expect(validateUpdateJob({ ...endPatch, endDate: "2024-02-28" }, draft)).toEqual({ errors: { endDate: "OUT_OF_RANGE" } });
});

it("accepts the signed int32 maximum for IDs and versions", () => {
  const max = 2147483647;
  const creation = { ...draft, clientId: max, supervisorId: max, technicianIds: [max - 1] };
  const patch = { version: max, clientId: max };
  const team = { version: max, supervisorId: 51, technicianIds: [max] };
  expect(validateCreateJob(creation)).toEqual({ value: creation });
  expect(validateUpdateJob(patch)).toEqual({ value: patch });
  expect(validateJobAssignments(team)).toEqual({ value: team });
});

it.each([0, -1, 1.5, 2147483648, "41"])("rejects invalid ID and version %j", bad => {
  const code = typeof bad === "number" ? "OUT_OF_RANGE" : "INVALID_TYPE";
  expect(validateCreateJob({ ...draft, clientId: bad, supervisorId: bad, technicianIds: [bad] }))
    .toEqual({ errors: { clientId: code, supervisorId: code, "technicianIds.0": code } });
  expect(validateUpdateJob({ version: bad, clientId: bad })).toEqual({ errors: { version: code, clientId: code } });
  expect(validateJobAssignments({ version: bad, supervisorId: bad, technicianIds: [bad] }))
    .toEqual({ errors: { version: code, supervisorId: code, "technicianIds.0": code } });
});

it.each([0, 100, 101])("allows at most 100 technicians on create and replacement, received %s", count => {
  const technicianIds = Array.from({ length: count }, (_, index) => 100 + index);
  const creation = { ...draft, technicianIds };
  const team = { version: 1, supervisorId: 51, technicianIds };
  const invalid = { errors: { technicianIds: "OUT_OF_RANGE" } };
  expect(validateCreateJob(creation)).toEqual(count <= 100 ? { value: creation } : invalid);
  expect(validateJobAssignments(team)).toEqual(count <= 100 ? { value: team } : invalid);
});

it("requires a complete replacement and reports technician collisions at their slots", () => {
  expect(validateJobAssignments({ version: 1 })).toEqual({ errors: { supervisorId: "REQUIRED", technicianIds: "REQUIRED" } });
  const team = { supervisorId: 51, technicianIds: [65, 51, 65] };
  const invalid = { errors: { "technicianIds.1": "OUT_OF_RANGE", "technicianIds.2": "DUPLICATE" } };
  expect(validateCreateJob({ ...draft, ...team })).toEqual(invalid);
  expect(validateJobAssignments({ version: 1, ...team })).toEqual(invalid);
});

it("marks only the first supervisor slot as a cross-role collision on create and replacement", () => {
  const team = { supervisorId: 51, technicianIds: [51, 51] };
  const invalid = { errors: { "technicianIds.0": "OUT_OF_RANGE", "technicianIds.1": "DUPLICATE" } };
  expect(validateCreateJob({ ...draft, ...team })).toEqual(invalid);
  expect(validateJobAssignments({ version: 1, ...team })).toEqual(invalid);
});

it("requires a UUID idempotency key and normalizes only its case", () => {
  const key = "CC4A7E27-70EA-4208-94A8-779C3D540B85";
  expect(normalizeIdempotencyKey(key)).toEqual({ value: key.toLowerCase() });
  expect(normalizeIdempotencyKey(undefined)).toEqual({ errors: { "Idempotency-Key": "REQUIRED" } });
  expect(normalizeIdempotencyKey(` ${key}`)).toEqual({ errors: { "Idempotency-Key": "INVALID_FORMAT" } });
});
