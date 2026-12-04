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

it.each([undefined, null, [], "{}", 0])("reports the body and still identifies required fields for %j", input => {
  const body = input === undefined ? "REQUIRED" : "INVALID_TYPE";
  expect(validateCreateJob(input)).toEqual({ errors: {
    body, jobCode: "REQUIRED", name: "REQUIRED", location: "REQUIRED", clientId: "REQUIRED",
    supervisorId: "REQUIRED", startDate: "REQUIRED", endDate: "REQUIRED",
  } });
  expect(validateUpdateJob(input)).toEqual({ errors: { body, version: "REQUIRED" } });
  expect(validateJobAssignments(input)).toEqual({ errors: {
    body, version: "REQUIRED", supervisorId: "REQUIRED", technicianIds: "REQUIRED",
  } });
});

it("distinguishes wrong input types from blank or omitted fields", () => {
  expect(validateCreateJob({
    ...draft, jobCode: null, name: 0, location: [], description: false, clientId: null, startDate: null, technicianIds: null,
  })).toEqual({ errors: {
    jobCode: "INVALID_TYPE", name: "INVALID_TYPE", location: "INVALID_TYPE", description: "INVALID_TYPE",
    clientId: "INVALID_TYPE", startDate: "INVALID_TYPE", technicianIds: "INVALID_TYPE",
  } });
  expect(validateUpdateJob({ version: null, endDate: 20240430, location: true }, draft)).toEqual({ errors: {
    version: "INVALID_TYPE", endDate: "INVALID_TYPE", location: "INVALID_TYPE",
  } });
  expect(validateJobAssignments({ version: 1, supervisorId: 51, technicianIds: { 0: 61 } }))
    .toEqual({ errors: { technicianIds: "INVALID_TYPE" } });
  expect(validateSearch(undefined)).toEqual({ errors: { "query.q": "REQUIRED" } });
});

it.each([[NaN, "OUT_OF_RANGE"], [Infinity, "OUT_OF_RANGE"], [null, "INVALID_TYPE"]] as const)(
  "reports separate invalid technician IDs for %s without treating them as duplicates", (value, code) => {
    const technicianIds = [value, undefined, value];
    delete technicianIds[1];
    expect(validateJobAssignments({ version: 1, supervisorId: 51, technicianIds })).toEqual({
      errors: { "technicianIds.0": code, "technicianIds.1": "REQUIRED", "technicianIds.2": code },
    });
  },
);

it.each(["🛠", "e\u0301"])("counts Unicode code points in jobs text without changing %s", character => {
  const width = character === "🛠" ? 1 : 2;
  const limitText = (max: number) => character.repeat(max / width);
  const text = { name: limitText(200), location: limitText(500), description: limitText(500) };
  expect(validateCreateJob({ ...draft, ...text })).toEqual({ value: { ...draft, ...text } });
  expect(validateUpdateJob({ version: 1, ...text })).toEqual({ value: { version: 1, ...text } });
  expect(validateSearch(` \t${limitText(100)}\n `)).toEqual({ value: limitText(100) });
  const over = { name: text.name + "x", location: text.location + "x", description: text.description + "x" };
  const errors = { errors: { name: "OUT_OF_RANGE", location: "OUT_OF_RANGE", description: "OUT_OF_RANGE" } };
  expect(validateCreateJob({ ...draft, ...over })).toEqual(errors);
  expect(validateUpdateJob({ version: 1, ...over })).toEqual(errors);
  expect(validateSearch(limitText(100) + "x")).toEqual({ errors: { "query.q": "OUT_OF_RANGE" } });
});

it("trims whitespace before checking controls and keeps undefined optionals omitted", () => {
  expect(validateCreateJob({ ...draft, jobCode: "\tOBR-001\n", description: undefined, technicianIds: undefined }))
    .toEqual({ value: draft });
  expect(validateUpdateJob({ version: 1, name: "\tObra\n", description: undefined, clientId: undefined }))
    .toEqual({ value: { version: 1, name: "Obra" } });
  expect(validateUpdateJob({ version: 1, description: "A\u007fB" }))
    .toEqual({ errors: { description: "INVALID_FORMAT" } });
});

it.each([null, 42, {}, "00000000-0000-0000-0000-00000000000G"])("rejects a non-UUID idempotency key %j", value => {
  expect(normalizeIdempotencyKey(value)).toEqual({ errors: { "Idempotency-Key": "INVALID_FORMAT" } });
});

it("distinguishes an empty idempotency key and accepts a syntactically valid UUID without a version restriction", () => {
  expect(normalizeIdempotencyKey("")).toEqual({ errors: { "Idempotency-Key": "REQUIRED" } });
  expect(normalizeIdempotencyKey("00000000-0000-0000-0000-000000000000"))
    .toEqual({ value: "00000000-0000-0000-0000-000000000000" });
});

it.each([
  ["2026-01", 31], ["2026-02", 28], ["2024-02", 29], ["2026-03", 31],
  ["2026-04", 30], ["2026-05", 31], ["2026-06", 30], ["2026-07", 31],
  ["2026-08", 31], ["2026-09", 30], ["2026-10", 31], ["2026-11", 30], ["2026-12", 31],
])("accepts the last calendar day and rejects the next day in %s", (month, lastDay) => {
  expect(isBusinessDate(`${month}-${lastDay}`)).toBe(true);
  expect(isBusinessDate(`${month}-${lastDay + 1}`)).toBe(false);
});
