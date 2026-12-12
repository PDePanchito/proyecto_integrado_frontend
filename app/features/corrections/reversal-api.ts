import { z } from "zod";
import { decodePageProjection, isUtcTimestamp } from "../../lib/http/response-data";
import { maxInteger } from "../items/item";
import { createCorrectionApi } from "./correction-api";

export type ReversalRole = "warehouse" | "management";
export type ReversalDecision = "authorize" | "reject";
export const reversalPageSize = 20;
const api = createCorrectionApi();
const id = z.int().min(1).max(maxInteger);
const instant = z.string().refine(isUtcTimestamp);
const reason = z.string().min(1).max(1000).refine(value => value === value.trim() &&
  [...value].every(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127));
const delta = z.string().regex(/^-?\d+\.\d{3}$/);
const movementShape = z.object({
  id, folio: z.string(), warehouseId: id, jobId: id.nullable(), occurredAt: instant, reversesId: id.nullable(),
  type: z.enum(["ingreso_compra", "egreso_obra", "devolucion_obra", "merma", "ajuste_conteo", "reversa"]),
  lines: z.array(z.object({
    id, itemId: id, unit: z.enum(["UN", "M"]), quantity: z.string().regex(/^\d+\.\d{3}$/),
    stockDelta: delta, deliveredDelta: delta,
    unitCost: z.string().regex(/^\d+\.\d{2}$/).optional(), lineAmount: z.string().regex(/^\d+\.\d{5}$/).optional(),
  })).min(1).max(100),
});
const reversalShape = z.object({
  id, movementId: id, reason, requestedBy: id, requestedAt: instant,
  status: z.enum(["pending", "authorized", "rejected"]),
  decisionReason: reason.nullable(), decidedBy: id.nullable(), decidedAt: instant.nullable(), reversalMovementId: id.nullable(),
}).refine(request => (request.status === "authorized") === (request.reversalMovementId !== null) &&
  [request.decisionReason, request.decidedBy, request.decidedAt].every(value => (value === null) === (request.status === "pending")));

export type ReversalMovement = z.infer<typeof movementShape>;
export type ReversalRequest = z.infer<typeof reversalShape>;

function validateReceipt(_request: ReversalRequest, response: Response) {
  if (response.headers.has("Location")) throw new Error("Unexpected reversal Location");
}

function decodeMovement(body: unknown, role: ReversalRole) {
  const movement = movementShape.parse(body);
  const priced = role === "management";
  if (movement.folio !== `MOV-${movement.id}` || (movement.reversesId !== null) !== (movement.type === "reversa") ||
      movement.lines.some(line => (line.unitCost !== undefined) !== priced || (line.lineAmount !== undefined) !== priced)) {
    throw new Error("Invalid inventory movement");
  }
  return movement;
}

function list<T extends { id: number }>(resource: string, offset: number, signal: AbortSignal, decode: (value: unknown) => T,
  filters: Record<string, string> = {}) {
  const limit = reversalPageSize;
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset), ...filters });
  return api.get(`inventory/${resource}?${query}`, signal, value => decodePageProjection(value, { limit, offset }, maxInteger, decode));
}

export function listReversalMovements(offset: number, role: ReversalRole, signal: AbortSignal) {
  return list("movements", offset, signal, body => decodeMovement(body, role));
}

export function listReversalRequests(offset: number, signal: AbortSignal, status?: "pending", movementId?: number) {
  return list("reversal-requests", offset, signal, body => {
    const request = reversalShape.parse(body);
    if ((status && request.status !== status) || (movementId && request.movementId !== movementId)) throw new Error("Unexpected reversal request");
    return request;
  }, { ...(status && { status }), ...(movementId && { movementId: String(movementId) }) });
}

export function getReversalMovement(movementId: number, role: ReversalRole, signal: AbortSignal) {
  return api.get(`inventory/movements/${movementId}`, signal, body => {
    const movement = decodeMovement(body, role);
    if (movement.id !== movementId) throw new Error("Unexpected movement");
    return movement;
  });
}

export function prepareReversalRequest(movementId: number, reason: string, actorId: number) {
  return api.preparePost(`inventory/movements/${movementId}/reversal-requests`, { reason }, body => {
    const request = reversalShape.parse(body);
    if (request.movementId !== movementId || request.requestedBy !== actorId || request.reason !== reason || request.status !== "pending") {
      throw new Error("Unexpected reversal receipt");
    }
    return request;
  }, { validateResponse: validateReceipt });
}

export function prepareReversalDecision(original: ReversalRequest, action: ReversalDecision, reason: string, actorId: number) {
  return api.preparePost(`inventory/reversal-requests/${original.id}/decision`, { action, reason }, body => {
    const request = reversalShape.parse(body);
    if (request.id !== original.id || request.movementId !== original.movementId || request.reason !== original.reason ||
        request.requestedBy !== original.requestedBy || request.requestedAt !== original.requestedAt ||
        request.decisionReason !== reason || request.decidedBy !== actorId ||
        request.status !== (action === "authorize" ? "authorized" : "rejected") || request.reversalMovementId === original.movementId) {
      throw new Error("Unexpected reversal decision receipt");
    }
    return request;
  }, { status: 200, validateResponse: validateReceipt });
}
