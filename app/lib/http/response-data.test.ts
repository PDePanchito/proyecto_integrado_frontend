import { expect, it, vi } from "vitest";
import {
  captureArray, captureFields, captureInput, checkNameOrder, decodePageProjection, isStoredText, isUtcTimestamp, utcInstant,
} from "./response-data";

it("captures required and optional fields and projects away ignored extensions", () => {
  expect(captureFields({ id: 1 }, ["id"], { optional: ["note"] })).toEqual({ id: 1 });
  expect(captureFields({ id: 1, note: null, extra: true }, ["id"], {
    optional: ["note"], extra: "ignore",
  })).toEqual({ id: 1, note: null });
  expect(() => captureFields({ id: 1, extra: true }, ["id"])).toThrow("Unexpected record field");
  expect(() => captureFields({ note: null }, ["id"], { optional: ["note"] })).toThrow("Missing record field");
});

it.each([null, 1, []])("rejects non-record JSON %j", value => {
  expect(() => captureFields(value, ["id"])).toThrow("Invalid record");
});

it("decodes an array at its limit and rejects invalid arrays before decoding", () => {
  const decode = vi.fn(Number);
  expect(captureArray(["1", "2"], 2, decode)).toEqual([1, 2]);
  decode.mockClear();
  expect(() => captureArray({ length: 1 }, 2, decode)).toThrow("Invalid array");
  expect(() => captureArray(["1", "2", "3"], 2, decode)).toThrow("Invalid array");
  expect(decode).not.toHaveBeenCalled();
});

const pagination = { limit: 2, offset: 1 };
const page = { ...pagination, total: 3, items: [2, 3] };
const decodeId = (item: unknown) => ({ id: Number(item) });

it("decodes a complete page at the total limit and accepts an empty page past the end", () => {
  expect(decodePageProjection(page, pagination, 3, decodeId)).toEqual({
    ...page, items: [{ id: 2 }, { id: 3 }],
  });
  expect(decodePageProjection({ ...page, total: 0, items: [] }, pagination, 3, decodeId)).toEqual({
    ...pagination, total: 0, items: [],
  });
});

it.each([
  { total: "3" }, { total: 2.5 }, { total: -1 }, { total: 4 }, { limit: 1 }, { offset: 0 },
])("rejects invalid page metadata %j", invalid => {
  expect(() => decodePageProjection({ ...page, ...invalid }, pagination, 3, decodeId)).toThrow("Invalid paginated response");
});

it.each([{ items: [2] }, { items: [2, 2] }])("rejects incomplete or duplicate page membership %j", invalid => {
  expect(() => decodePageProjection({ ...page, ...invalid }, pagination, 3, decodeId)).toThrow("Invalid page membership");
});

it("requires increasing IDs within a repeated name while respecting server collation", () => {
  const first = { id: 2, name: "A" };
  const next = { id: 3, name: "A" };
  const other = { id: 1, name: "B" };
  const name = (item: typeof first) => item.name;
  expect(() => checkNameOrder([first, next, other], name)).not.toThrow();
  expect(() => checkNameOrder([next, first], name)).toThrow("Invalid lookup order");
  expect(() => checkNameOrder([first, other, next], name)).toThrow("Invalid lookup order");
});

it("validates stored text by code points and rejects blank, untrimmed, and control text", () => {
  expect(isStoredText("🔧🔧", 2)).toBe(true);
  for (const value of [1, "", " a", "a\u0000", "🔧🔧a"]) {
    expect(isStoredText(value, 2)).toBe(false);
  }
});

it("accepts real UTC timestamps and rejects malformed or impossible dates", () => {
  expect(isUtcTimestamp("2024-02-29T23:59:59.999Z")).toBe(true);
  expect(isUtcTimestamp("2024-02-29T00:00:00Z")).toBe(true);
  for (const value of [null, "2024-02-29T24:00:00Z", "2024-13-01T00:00:00Z", "2024-02-30T00:00:00Z"]) {
    expect(isUtcTimestamp(value)).toBe(false);
  }
});

it.each([".000123", ".1", ".123456789"])("accepts UTC timestamps with fraction %s", fraction => {
  expect(isUtcTimestamp(`2024-02-29T00:00:00${fraction}Z`)).toBe(true);
});

it.each([
  "2024-02-29T00:00:00.1234567890Z",
  "2024-02-29T00:00:00.123",
  "2024-02-30T00:00:00.000123Z",
])("rejects invalid fractional timestamp %s", value => {
  expect(isUtcTimestamp(value)).toBe(false);
});

it("compares equal UTC instants with different fractional string lengths", () => {
  expect(utcInstant("2024-02-29T00:00:00.1Z")).toBe(utcInstant("2024-02-29T00:00:00.100000000Z"));
  expect(utcInstant("1970-01-01T00:00:00Z")).toBe(utcInstant("1970-01-01T00:00:00.000000000Z"));
});

it("orders distinct nanoseconds within a millisecond and across the epoch", () => {
  const timestamps = [
    "1969-12-31T23:59:59.999999999Z",
    "1970-01-01T00:00:00Z",
    "1970-01-01T00:00:00.000000001Z",
    "2024-02-29T00:00:00.000123001Z",
    "2024-02-29T00:00:00.000123002Z",
  ].map(utcInstant);
  for (let index = 1; index < timestamps.length; index++) {
    expect(timestamps[index]).toBeGreaterThan(timestamps[index - 1]);
  }
});

it("captures allowed input in a new record and rejects unexpected input keys", () => {
  const input = { name: "Project", description: null };
  const captured = captureInput(input, ["name", "description"]);
  expect(captured).toEqual(input);
  expect(captured).not.toBe(input);
  expect(captureInput({}, ["name"])).toEqual({});
  expect(captureInput({ ...input, id: 1 }, ["name", "description"])).toBeUndefined();
});
