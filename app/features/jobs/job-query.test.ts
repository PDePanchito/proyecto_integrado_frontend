import { afterEach, expect, it, vi } from "vitest";
import {
  defaultAgendaFilters, isJobStatus, pageOffset, parseAgendaFilters, parseJobFilters, parseJobId,
  santiagoToday, serializeJobQuery, todayDateFilters,
} from "./job-query";

afterEach(() => vi.useRealTimers());

it("defaults only the all-date agenda to open status", () => {
  const expected = { status: "en_proceso", limit: 20, offset: 0 };
  expect(parseAgendaFilters(new URLSearchParams())).toEqual({ value: expected });
  expect(parseJobFilters(new URLSearchParams())).toEqual({ value: { limit: 20, offset: 0 } });
  expect(serializeJobQuery("agenda", defaultAgendaFilters).value?.params.toString())
    .toBe("status=en_proceso&limit=20&offset=0");
});

it("round-trips register URL filters without adding a status", () => {
  const parsed = parseJobFilters(new URLSearchParams("clientId=41&to=2026-12-04&page=2&limit=1"));
  expect(parsed).toEqual({ value: { clientId: 41, to: "2026-12-04", limit: 1, offset: 1 } });
  for (const filters of [parsed.value!, { ...parsed.value!, status: undefined }]) {
    expect(serializeJobQuery("jobs", filters).value?.params.toString())
      .toBe("clientId=41&to=2026-12-04&limit=1&offset=1");
  }
});

it.each([
  ["jobs", { status: "en_proceso", page: 2 }, { query: "UNEXPECTED_PARAMETER" }],
  ["jobs", { status: undefined, clientId: "41", supervisorId: null, offset: -1 }, {
    "query.clientId": "INVALID_TYPE", "query.supervisorId": "INVALID_TYPE",
    "query.offset": "OUT_OF_RANGE",
  }],
  ["jobs", { status: null, from: 20240229, to: "2024-02-30" }, {
    "query.status": "INVALID_TYPE", "query.from": "INVALID_TYPE", "query.to": "INVALID_FORMAT",
  }],
  ["jobs", { status: "en_proceso", q: "" }, { "query.q": "REQUIRED" }],
  ["jobs", { status: "en_proceso", q: "A\u0000B" }, { "query.q": "INVALID_FORMAT" }],
  ["agenda", { status: "finalizada", accountId: 2147483648 }, { "query.accountId": "OUT_OF_RANGE" }],
  ["agenda", {}, { "query.status": "REQUIRED" }],
  ["agenda", { status: undefined }, { "query.status": "REQUIRED" }],
  ["accounts", { q: null }, { "query.role": "REQUIRED", "query.q": "INVALID_TYPE" }],
  ["accounts", { role: "management" }, { "query.role": "INVALID_FORMAT" }],
] as const)("rejects invalid %s query input %j before serializing it", (kind, input, errors) => {
  expect(serializeJobQuery(kind, input as never)).toEqual({ errors });
});

it("encodes a technician role, literal search and the largest pagination values", () => {
  const q = "🛠".repeat(49) + "%_";
  const result = serializeJobQuery("accounts", { role: "technician", q: ` ${q} `, limit: 100, offset: 2147483647 });
  expect(result.value).toMatchObject({ params: expect.any(URLSearchParams), limit: 100, offset: 2147483647 });
  expect([...result.value!.params]).toEqual([
    ["role", "technician"], ["q", q], ["limit", "100"], ["offset", "2147483647"],
  ]);
});

it("keeps filters unique and validates explicit empty values in the URL", () => {
  const query = "status=&q=&clientId=&from=&page=0&technicianId=1&technicianId=2";
  expect(parseJobFilters(new URLSearchParams(query))).toEqual({ errors: {
    "query.status": "INVALID_FORMAT", "query.q": "REQUIRED", "query.clientId": "INVALID_FORMAT",
    "query.from": "INVALID_FORMAT", "query.page": "OUT_OF_RANGE", "query.technicianId": "INVALID_TYPE",
  } });
});

it.each([[0, 20], [1.5, 20], [Infinity, 20], [1, 0], [1, 101], [1, 1.5], [2147483649, 1]])(
  "rejects page %s with limit %s even when the calculated offset would fit", (page, limit) => {
    expect(pageOffset(page, limit)).toBeUndefined();
  },
);

it("accepts only the exact job status strings and accepts both path ID boundaries", () => {
  expect(["en_proceso", "finalizada", " finalizada", "FINALIZADA", "", null, undefined, 1].filter(isJobStatus))
    .toEqual(["en_proceso", "finalizada"]);
  expect(parseJobId("1")).toBe(1);
  for (const id of [" 1", "1 ", "1\n", "١", "1e2", "-1", "9".repeat(400)]) expect(parseJobId(id)).toBeUndefined();
  expect(pageOffset(2147483648, 1)).toBe(2147483647);
});

it("uses Santiago winter time for an explicitly supplied date", () => {
  expect(todayDateFilters(new Date("2026-07-01T03:59:59Z"))).toEqual({ from: "2026-06-30", to: "2026-06-30" });
  expect(santiagoToday(new Date("2026-07-01T04:00:00Z"))).toBe("2026-07-01");
});

it("pads early Gregorian years and rejects invalid date objects", () => {
  expect(santiagoToday(new Date("0001-01-02T12:00:00Z"))).toBe("0001-01-02");
  expect(() => todayDateFilters(new Date(NaN))).toThrow(RangeError);
});

it("combines a literal search and exact client ID with date filters and numbered pagination", () => {
  const parsed = parseJobFilters(new URLSearchParams("status=finalizada&q=+OBR_%25+&clientId=2147483647&supervisorId=51&technicianId=61&from=2024-02-29&to=2024-02-29&page=3&limit=100"));
  expect(parsed.value).toEqual({
    status: "finalizada", q: "OBR_%", clientId: 2147483647, supervisorId: 51, technicianId: 61, from: "2024-02-29", to: "2024-02-29", limit: 100, offset: 200,
  });
  expect(serializeJobQuery("jobs", parsed.value!).value?.params.toString())
    .toBe("status=finalizada&q=OBR_%25&clientId=2147483647&supervisorId=51&technicianId=61&from=2024-02-29&to=2024-02-29&limit=100&offset=200");
});

it.each([
  ["offset=1&offset=2", "query.offset", "INVALID_TYPE"], ["limit%5B%5D=20", "query", "UNEXPECTED_PARAMETER"],
  ["offset=%2B1", "query.offset", "INVALID_FORMAT"], ["limit=1.5", "query.limit", "INVALID_FORMAT"],
  ["offset=-1", "query.offset", "INVALID_FORMAT"], ["offset=2147483648", "query.offset", "OUT_OF_RANGE"],
  ["limit=0", "query.limit", "OUT_OF_RANGE"], ["limit=101", "query.limit", "OUT_OF_RANGE"],
  ["status=all", "query.status", "INVALID_FORMAT"], ["status=en_proceso&status=finalizada", "query.status", "INVALID_TYPE"],
  ["from=2024-02-29&to=2024-02-28", "query.to", "OUT_OF_RANGE"],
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

it("round-trips a from-only agenda URL into the outgoing query", () => {
  const parsed = parseAgendaFilters(new URLSearchParams("from=2028-02-29"));
  expect(parsed).toEqual({ value: { status: "en_proceso", from: "2028-02-29", limit: 20, offset: 0 } });
  expect(serializeJobQuery("agenda", parsed.value!).value?.params.toString())
    .toBe("status=en_proceso&from=2028-02-29&limit=20&offset=0");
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

it.each([
  ["0001-01-01T04:42:44.999Z", undefined],
  ["0001-01-01T04:42:45.000Z", "0001-01-01"],
  ["+010000-01-01T02:59:59.999Z", "9999-12-31"],
  ["+010000-01-01T03:00:00.000Z", undefined],
] as const)("applies the local date bounds to %s", (instant, date) => {
  const now = new Date(instant);
  if (date === undefined) expect(() => todayDateFilters(now)).toThrow(RangeError);
  else expect(todayDateFilters(now)).toEqual({ from: date, to: date });
});

it.each(["clientId", "supervisorId", "technicianId", "accountId"] as const)(
  "round-trips the lower query integer bound for %s separately from path syntax", field => {
    const [parse, kind] = field === "accountId" ? [parseAgendaFilters, "agenda"] as const : [parseJobFilters, "jobs"] as const;
    const parsed = parse(new URLSearchParams(`${field}=1&offset=01`));
    expect(parsed.value).toMatchObject({ [field]: 1, offset: 1 });
    const sent = serializeJobQuery(kind, parsed.value!).value?.params;
    expect(sent?.get(field)).toBe("1");
    expect(sent?.get("offset")).toBe("1");
    expect(parse(new URLSearchParams(`${field}=0`))).toEqual({ errors: { [`query.${field}`]: "OUT_OF_RANGE" } });
    expect(parseJobId("01")).toBeUndefined();
    expect(parseJobId("1")).toBe(1);
  },
);

it("ignores inherited status and client ID in register filters", () => {
  const input = Object.create({ status: "en_proceso", clientId: 41 });
  expect(serializeJobQuery("jobs", input).value?.params.toString()).toBe("limit=20&offset=0");
  const result = serializeJobQuery("jobs", Object.assign(input, { status: "en_proceso" }));
  expect(result.value?.params.toString()).toBe("status=en_proceso&limit=20&offset=0");
});

it.each([null, [], 1])("rejects a non-object query input %j with validation issues", input => {
  expect(() => serializeJobQuery("jobs", input as never)).not.toThrow();
  expect(serializeJobQuery("jobs", input as never)).toEqual({ errors: { query: "INVALID_TYPE" } });
});

it("does not capture an inherited optional value from a fabricated own-key entry", () => {
  const input = Object.assign(Object.create({ clientId: 41 }), { status: "en_proceso" });
  const proxy = new Proxy(input, { ownKeys: () => ["status", "clientId"] });
  const result = serializeJobQuery("jobs", proxy);
  expect(result.value?.params.has("clientId")).toBe(false);
});

it("validates runtime input types before URL helper coercion or arithmetic", () => {
  const toString = vi.fn().mockReturnValueOnce("1").mockReturnValueOnce("1").mockReturnValue("-1");
  expect(parseJobId([1] as unknown as string)).toBeUndefined();
  expect(parseJobId({ toString } as unknown as string)).toBeUndefined();
  expect(toString).not.toHaveBeenCalled();
  expect(pageOffset(1n as unknown as number)).toBeUndefined();
  expect(pageOffset(1, 1n as unknown as number)).toBeUndefined();
});
