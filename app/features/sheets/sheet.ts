import { z } from "zod";
import { isUtcTimestamp, utcInstant } from "../../lib/http/response-data";
import type { NavigationRole } from "../navigation/role-navigation";

export const sheetId = z.number().int().min(1).max(2147483647);
const timestamp = z.string().refine(isUtcTimestamp);
const text = z.string().min(1).refine(value => value === value.trim() && !/\p{Cc}/u.test(value));
export const isSheetDescription = (value: string) => [...value].every(char => char === "\n" || char === "\r" || !/\p{Cc}/u.test(char));
const decimal = z.string().regex(/^(?:0|[1-9]\d{0,14})\.\d{3}$/);
const status = z.enum(["draft", "approved"]);
const author = z.strictObject({ id: sheetId, displayName: text });
const times = { createdAt: timestamp, updatedAt: timestamp };
const summary = z.strictObject({ id: sheetId, jobId: sheetId, author, version: sheetId, currentVersionId: sheetId, status, ...times });
const version = z.strictObject({
  id: sheetId, sheetId, number: sheetId, replacesVersionId: sheetId.nullable(), status,
  serviceTypeId: text.nullable(), checklistVersion: sheetId.nullable(),
  answers: z.array(z.strictObject({ itemId: text, checked: z.boolean() })),
  description: z.string().nullable(), hours: decimal.nullable(),
  materials: z.array(z.strictObject({ itemId: sheetId, unit: z.enum(["UN", "M"]), quantity: decimal.refine(value => value !== "0.000") })),
  photoFileIds: z.array(sheetId), signatureFileId: sheetId.nullable(), ...times,
  submittedAt: timestamp.nullable(), approvedAt: timestamp.nullable(), approvalOrigin: z.literal("automatic").nullable(),
});
const sheet = summary.omit({ status: true }).extend({ versionIds: z.array(sheetId).min(1), currentVersion: version });
export type SheetSummary = z.infer<typeof summary>;
export type ServiceSheet = z.infer<typeof sheet>;
export type SheetScope = { jobId: number; userId: number; role: NavigationRole };
export const canReadSheets = (role: NavigationRole): role is "technician" | "supervisor" | "management" => ["technician", "supervisor", "management"].includes(role);
const unique = (values: unknown[]) => new Set(values).size === values.length;
function assert(valid: boolean): asserts valid { if (!valid) throw new Error("Invalid service sheet response"); }
function checkTimes(value: { createdAt: string; updatedAt: string }) { assert(utcInstant(value.updatedAt) >= utcInstant(value.createdAt)); }
function checkScope(value: { jobId: number; author: { id: number } }, scope: SheetScope) {
  assert(canReadSheets(scope.role) && value.jobId === scope.jobId && (scope.role !== "technician" || value.author.id === scope.userId));
}
export function decodeSheetSummary(body: unknown, scope: SheetScope): SheetSummary {
  const value = summary.parse(body); checkTimes(value); checkScope(value, scope); return value;
}
export function decodeSheet(body: unknown, scope: SheetScope, id?: number): ServiceSheet {
  const value = sheet.parse(body); const current = value.currentVersion;
  checkScope(value, scope); checkTimes(value); checkTimes(current);
  assert(id === undefined || value.id === id);
  assert(current.id === value.currentVersionId && current.sheetId === value.id && unique(value.versionIds));
  assert(value.versionIds.at(-1) === current.id && current.number === value.versionIds.length && value.version >= current.number);
  assert(current.replacesVersionId === (value.versionIds.at(-2) ?? null));
  // Initial rows use independent clock_timestamp() defaults; only mutations synchronize them.
  assert(utcInstant(current.createdAt) >= utcInstant(value.createdAt));
  decodeSheetVersion(current);
  return value;
}

export type SheetVersion = z.infer<typeof version>;
export function decodeSheetVersion(body: unknown): SheetVersion {
  const current = version.parse(body); checkTimes(current);
  assert((current.serviceTypeId === null) === (current.checklistVersion === null));
  assert(current.serviceTypeId !== null || current.answers.length === 0);
  assert(unique(current.answers.map(answer => answer.itemId)) && unique(current.materials.map(line => line.itemId)) && unique(current.photoFileIds));
  assert(!current.signatureFileId || !current.photoFileIds.includes(current.signatureFileId));
  assert(current.description === null || (current.description === current.description.trim() && current.description.length > 0 && isSheetDescription(current.description)));
  if (current.status === "draft") assert(current.submittedAt === null && current.approvedAt === null && current.approvalOrigin === null);
  else {
    assert(current.serviceTypeId !== null && current.description !== null && current.hours !== null && current.signatureFileId !== null && current.photoFileIds.length >= 3);
    assert(current.submittedAt !== null && current.approvedAt !== null && current.approvalOrigin === "automatic");
    assert(utcInstant(current.submittedAt) === utcInstant(current.approvedAt) && utcInstant(current.approvedAt) === utcInstant(current.updatedAt));
  }
  return current;
}
