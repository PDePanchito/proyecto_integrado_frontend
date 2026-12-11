import { utcInstant } from "../../lib/http/response-data";
import { decodeSheet, decodeSheetVersion, type ServiceSheet, type SheetScope } from "./sheet";

export function decodeHistoryVersion(body: unknown, current: ServiceSheet, id: number) {
  const value = decodeSheetVersion(body), index = current.versionIds.indexOf(id);
  if (index < 0 || value.id !== id || value.sheetId !== current.id || value.number !== index + 1 ||
    value.replacesVersionId !== (current.versionIds[index - 1] ?? null) ||
    utcInstant(value.createdAt) < utcInstant(current.createdAt) ||
    (id !== current.currentVersionId && (value.status !== "approved" || utcInstant(value.updatedAt) > utcInstant(current.currentVersion.createdAt))))
    throw new Error("Invalid historical version");
  return value;
}
export function decodeCorrection(body: unknown, scope: SheetScope, original: ServiceSheet) {
  const value = decodeSheet(body, scope, original.id), next = value.currentVersion, previous = original.currentVersion;
  const copied = ["serviceTypeId", "checklistVersion", "answers", "description", "hours", "materials"] as const;
  if (value.version !== original.version + 1 || value.author.id !== original.author.id ||
    utcInstant(value.createdAt) !== utcInstant(original.createdAt) || utcInstant(value.updatedAt) < utcInstant(original.updatedAt) ||
    original.versionIds.includes(next.id) || JSON.stringify(value.versionIds) !== JSON.stringify([...original.versionIds, next.id]) ||
    next.status !== "draft" || next.replacesVersionId !== previous.id || next.number !== previous.number + 1 ||
    next.photoFileIds.length !== 0 || next.signatureFileId !== null ||
    utcInstant(next.createdAt) !== utcInstant(next.updatedAt) || utcInstant(next.updatedAt) !== utcInstant(value.updatedAt) ||
    copied.some(key => JSON.stringify(next[key]) !== JSON.stringify(previous[key]))) throw new Error("Invalid correction receipt");
  return value;
}
