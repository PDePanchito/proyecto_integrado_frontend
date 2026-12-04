export function captureFields<K extends string>(
  value: unknown, fields: readonly K[], { optional = [], extra }: {
    optional?: readonly string[]; extra?: "ignore";
  } = {},
): Record<K, unknown> & Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid record");
  const record = value as Record<string, unknown>;
  const allowed = [...fields, ...optional];
  if (!extra && Object.keys(record).some(key => !allowed.includes(key))) throw new Error("Unexpected record field");
  if (fields.some(field => !Object.hasOwn(record, field))) throw new Error("Missing record field");
  return Object.fromEntries(allowed.filter(field => Object.hasOwn(record, field)).map(field => [field, record[field]])) as
    Record<K, unknown> & Record<string, unknown>;
}

export function captureArray<T>(value: unknown, max: number, decode: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max) throw new Error("Invalid array");
  return value.map(decode);
}

export function decodePageProjection<T extends { id: number }>(
  value: unknown, pagination: { limit: number; offset: number }, maxTotal: number, decode: (item: unknown) => T, allowExtra = false,
) {
  const { limit, offset } = pagination;
  const page = captureFields(value, ["items", "total", "limit", "offset"], { extra: allowExtra ? "ignore" : undefined });
  const { total } = page;
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0 || total > maxTotal ||
      page.limit !== limit || page.offset !== offset) throw new Error("Invalid paginated response");

  const count = Math.max(0, Math.min(limit, total - offset));
  const items = captureArray(page.items, count, decode);
  if (items.length !== count || new Set(items.map(item => item.id)).size !== count) {
    throw new Error("Invalid page membership");
  }
  return { items, total, limit, offset };
}

export function checkNameOrder<T extends { id: number }>(items: readonly T[], name: (item: T) => string) {
  // B4 and D3 specify the ID tie-breaker but no wire collation for distinct names.
  const lastRun = new Map<string, number>();
  let run = 0;
  for (let index = 0; index < items.length; index++) {
    if (index > 0 && items[index - 1].id >= items[index].id) run++;
    const label = name(items[index]);
    const previous = lastRun.get(label);
    // A repeated label requires the same collation rank throughout the intervening rows.
    if (previous !== undefined && previous !== run) throw new Error("Invalid lookup order");
    lastRun.set(label, run);
  }
}

export function isStoredText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim() &&
    !/\p{Cc}/u.test(value) && [...value].length <= max;
}

export const utcInstant = Date.parse;

export function isUtcTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{3})?Z$/.test(value) ||
      !Number.isFinite(utcInstant(value))) return false;
  // Date.parse normalizes some impossible dates (e.g. February 30).
  return new Date(value).toISOString().slice(0, 10) === value.slice(0, 10);
}

export function captureInput(value: Record<string, unknown>, allowed: readonly string[]) {
  const entries = Object.entries(value);
  if (entries.some(([key]) => !allowed.includes(key))) return undefined;
  return Object.fromEntries(entries);
}
