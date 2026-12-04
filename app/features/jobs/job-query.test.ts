import { afterEach, expect, it, vi } from "vitest";
import {
  defaultAgendaFilters, pageOffset, parseAgendaFilters, parseJobFilters, parseJobId,
  santiagoToday, serializeJobQuery, todayDateFilters,
} from "./job-query";

afterEach(() => vi.useRealTimers());

it("defaults the register and all-date agenda to explicit open status and default pagination", () => {
  const expected = { status: "en_proceso", limit: 20, offset: 0 };
  expect(parseAgendaFilters(new URLSearchParams())).toEqual({ value: expected });
  expect(parseJobFilters(new URLSearchParams())).toEqual({ value: expected });
  expect(serializeJobQuery("agenda", defaultAgendaFilters).value?.params.toString())
    .toBe("status=en_proceso&limit=20&offset=0");
});

it("combines a literal search and exact client ID with date filters and numbered pagination", () => {
  const parsed = parseJobFilters(new URLSearchParams("status=finalizada&q=+OBR_%25+&clientId=2147483647&from=2024-02-29&to=2024-02-29&page=3&limit=100"));
  expect(parsed.value).toEqual({
    status: "finalizada", q: "OBR_%", clientId: 2147483647, from: "2024-02-29", to: "2024-02-29", limit: 100, offset: 200,
  });
  expect(serializeJobQuery("jobs", parsed.value!).value?.params.toString())
    .toBe("status=finalizada&q=OBR_%25&clientId=2147483647&from=2024-02-29&to=2024-02-29&limit=100&offset=200");
});

it.each([
  ["offset=1&offset=2", "query.offset", "INVALID_TYPE"], ["limit%5B%5D=20", "query", "UNEXPECTED_PARAMETER"],
  ["offset=%2B1", "query.offset", "INVALID_FORMAT"], ["limit=1.5", "query.limit", "INVALID_FORMAT"],
  ["offset=-1", "query.offset", "INVALID_FORMAT"], ["offset=2147483648", "query.offset", "OUT_OF_RANGE"],
  ["limit=0", "query.limit", "OUT_OF_RANGE"], ["limit=101", "query.limit", "OUT_OF_RANGE"],
  ["status=all", "query.status", "INVALID_FORMAT"], ["from=2024-02-29&to=2024-02-28", "query.to", "OUT_OF_RANGE"],
  ["page=1&offset=0", "query", "UNEXPECTED_PARAMETER"], ["page=107374184", "query.page", "OUT_OF_RANGE"],
])("rejects malformed register filters %s", (query, path, code) => {
  expect(parseJobFilters(new URLSearchParams(query)).errors).toEqual({ [path]: code });
});

it("accepts pagination limits and offsets at their bounds", () => {
  expect(parseJobFilters(new URLSearchParams("limit=1&offset=2147483647")).value)
    .toMatchObject({ limit: 1, offset: 2147483647 });
  expect(pageOffset(1)).toBe(0);
  expect(pageOffset(107374183)).toBe(2147483640);
  expect(pageOffset(107374184)).toBeUndefined();
});

it("recognizes only positive decimal path IDs within int32 bounds", () => {
  expect(parseJobId("2147483647")).toBe(2147483647);
  for (const id of [undefined, "", "2147483648", "0", "01", "+1", "1.5"]) expect(parseJobId(id)).toBeUndefined();
});

it("accepts an agenda account and either date bound but rejects register-only fields", () => {
  expect(parseAgendaFilters(new URLSearchParams("accountId=2147483647&to=9999-12-31")).value)
    .toEqual({ status: "en_proceso", limit: 20, offset: 0, accountId: 2147483647, to: "9999-12-31" });
  expect(parseAgendaFilters(new URLSearchParams("q=OBR&clientId=1")).errors).toEqual({ query: "UNEXPECTED_PARAMETER" });
});

it("uses the America/Santiago calendar across UTC midnight and the local date rollover", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T23:59:59Z"));
  expect(santiagoToday()).toBe("2026-12-04");
  vi.setSystemTime(new Date("2026-12-05T00:00:00Z"));
  expect(todayDateFilters()).toEqual({ from: "2026-12-04", to: "2026-12-04" });
  vi.setSystemTime(new Date("2026-12-05T03:00:00Z"));
  expect(todayDateFilters()).toEqual({ from: "2026-12-05", to: "2026-12-05" });
});
