import { captureFields, decodePageProjection, isStoredText, isUtcTimestamp } from "../../lib/http/response-data";
import { maxInteger, type ItemUnit, type WarehouseBalance } from "../items/item";
import { getItemBalanceByCode, getItemWarehouseBalance } from "../items/item-api";
import { createCorrectionApi } from "./correction-api";

const api = createCorrectionApi();
const countsPath = "inventory/counts";
export const countPageSize = 20;
export const countStatuses = ["pending", "closed", "authorized", "rejected"] as const;
export type CountStatus = typeof countStatuses[number];
export type CountAction = "authorize" | "reject";
export type Count = {
  id: number; warehouseId: number; itemId: number; unit: ItemUnit;
  expectedQuantity: string; countedQuantity: string; difference: string; expectedVersion: string;
  recordedBy: number; recordedAt: string; status: CountStatus;
  decisionReason: string | null; decidedBy: number | null; decidedAt: string | null;
  adjustmentMovementId: number | null;
};
const fields = [
  "id", "warehouseId", "itemId", "unit", "expectedQuantity", "countedQuantity", "difference", "expectedVersion",
  "recordedBy", "recordedAt", "status", "decisionReason", "decidedBy", "decidedAt", "adjustmentMovementId",
] as const;

const isId = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= maxInteger;
const isVersion = (value: unknown): value is string =>
  typeof value === "string" && /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n;
const quantityPattern = /^(0|[1-9]\d{0,14})\.\d{3}$/;
const differencePattern = /^-?(0|[1-9]\d{0,14})\.\d{3}$/;
const scaled = (value: string) => BigInt(value.replace(".", ""));

export function countQuantity(raw: string, unit: ItemUnit) {
  if (!/^\d+(?:\.\d{1,3})?$/.test(raw)) return undefined;
  const [whole, fraction = ""] = raw.split(".");
  const normalized = whole.replace(/^0+(?=\d)/, "");
  if (normalized.length > 15 || (unit === "UN" && /[1-9]/.test(fraction))) return undefined;
  return `${normalized}.${fraction.padEnd(3, "0")}`;
}

function decodeCount(body: unknown): Count {
  const row = captureFields(body, fields);
  if (!isId(row.id) || !isId(row.warehouseId) || !isId(row.itemId) || !isId(row.recordedBy) ||
      (row.unit !== "UN" && row.unit !== "M") || !isVersion(row.expectedVersion) || !isUtcTimestamp(row.recordedAt) ||
      typeof row.status !== "string" || !(countStatuses as readonly string[]).includes(row.status) ||
      typeof row.expectedQuantity !== "string" || !quantityPattern.test(row.expectedQuantity) ||
      (row.unit === "UN" && !row.expectedQuantity.endsWith(".000")) ||
      typeof row.countedQuantity !== "string" || countQuantity(row.countedQuantity, row.unit) !== row.countedQuantity ||
      typeof row.difference !== "string" || !differencePattern.test(row.difference) || row.difference === "-0.000" ||
      scaled(row.countedQuantity) - scaled(row.expectedQuantity) !== scaled(row.difference) ||
      (row.status === "closed") !== (row.difference === "0.000"))
    throw new Error("Invalid count");

  const decided = row.status === "authorized" || row.status === "rejected";
  if (decided ? (!isId(row.decidedBy) || !isUtcTimestamp(row.decidedAt) || !isStoredText(row.decisionReason, 1000))
    : (row.decidedBy !== null || row.decidedAt !== null || row.decisionReason !== null))
    throw new Error("Invalid count decision");
  if (row.status === "authorized" ? !isId(row.adjustmentMovementId) : row.adjustmentMovementId !== null)
    throw new Error("Invalid count adjustment");
  return row as Count;
}

export async function readCountBalance(warehouseId: number, code: string, signal: AbortSignal) {
  const balance = await getItemBalanceByCode(warehouseId, code, signal);
  if (balance.itemCode !== code || !isVersion(balance.version) || Object.hasOwn(balance, "currentListPrice"))
    throw new Error("Invalid count balance");
  return balance;
}

export function readCounts(status: CountStatus | "all", offset: number, signal: AbortSignal) {
  const params = new URLSearchParams({ limit: String(countPageSize), offset: String(offset) });
  if (status !== "all") params.set("status", status);
  return api.get(`${countsPath}?${params}`, signal, body => decodePageProjection(body, { limit: countPageSize, offset }, maxInteger, item => {
    const count = decodeCount(item);
    if (status !== "all" && count.status !== status) throw new Error("Count status outside query");
    return count;
  }));
}

export async function readCountItemLabel(warehouseId: number, itemId: number, signal: AbortSignal) {
  const balance = await getItemWarehouseBalance(warehouseId, itemId, signal);
  if (balance?.itemId === itemId) return `${balance.itemCode} · ${balance.name}`;
}

export function prepareCount(balance: WarehouseBalance, countedQuantity: string, actorId: number) {
  const payload = { warehouseId: balance.warehouseId, itemId: balance.itemId, countedQuantity, expectedVersion: balance.version };
  return api.preparePost(countsPath, payload, body => {
    const row = decodeCount(body);
    if (row.recordedBy !== actorId || row.unit !== balance.unit || row.warehouseId !== payload.warehouseId || row.itemId !== payload.itemId ||
        row.expectedVersion !== payload.expectedVersion || row.countedQuantity !== payload.countedQuantity ||
        row.expectedQuantity !== balance.quantity || (row.status !== "pending" && row.status !== "closed"))
      throw new Error("Count receipt mismatch");
    return row;
  }, { validateResponse: (row, response) => {
    if (response.headers.get("Location") !== `/api/inventory/counts/${row.id}`) throw new Error("Invalid count Location");
  } });
}

export function prepareCountDecision(count: Count, action: CountAction, reason: string, actorId: number) {
  return api.preparePost(`${countsPath}/${count.id}/decision`, { action, reason }, body => {
    const row = decodeCount(body);
    const stable = ["id", "warehouseId", "itemId", "unit", "expectedVersion", "expectedQuantity",
      "countedQuantity", "difference", "recordedBy", "recordedAt"] as const;
    if (stable.some(field => row[field] !== count[field]) || row.decidedBy !== actorId || row.decisionReason !== reason ||
        row.status !== (action === "authorize" ? "authorized" : "rejected"))
      throw new Error("Count decision receipt mismatch");
    return row;
  }, { status: 200, validateResponse: (_row, response) => {
    if (response.headers.has("Location")) throw new Error("Unexpected count decision Location");
  } });
}
