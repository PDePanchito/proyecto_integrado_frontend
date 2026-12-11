import { captureFields, isUtcTimestamp, utcInstant } from "../../lib/http/response-data";

export const maxFileBytes = 8 * 1024 * 1024;
export const fileSlots = ["before", "during", "after", "signature", "document"] as const;
export type FileSlot = typeof fileSlots[number];
export type StoredFile = {
  id: number; kind: "photo" | "signature" | "document"; slot: FileSlot;
  jobId: number | null; sheetId: number | null;
  contentType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
  byteSize: number; checksumSha256: string; uploadedBy: number;
  createdAt: string; immutableAt: string | null;
};
export type FileUploadInput = { file: Blob; slot: FileSlot; jobId?: number };

export const isFileId = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 2147483647;

const timestamp = (value: unknown): value is string => isUtcTimestamp(value) && value.endsWith("Z");

export function decodeFile(value: unknown): StoredFile {
  const file = captureFields(value, ["id", "kind", "slot", "jobId", "sheetId", "contentType", "byteSize",
    "checksumSha256", "uploadedBy", "createdAt", "immutableAt"]);
  if (!isFileId(file.id) || !isFileId(file.uploadedBy) ||
    !(file.jobId === null || isFileId(file.jobId)) || !(file.sheetId === null || isFileId(file.sheetId)) ||
    (file.sheetId !== null && file.jobId === null) ||
    !fileSlots.some(slot => slot === file.slot) ||
    file.kind !== (file.slot === "signature" || file.slot === "document" ? file.slot : "photo") ||
    !["image/jpeg", "image/png", "image/webp", "application/pdf"].some(type => type === file.contentType) ||
    (file.kind === "document" ? file.contentType !== "application/pdf" : file.contentType === "application/pdf") ||
    (file.kind === "signature" && file.contentType === "image/jpeg") ||
    typeof file.byteSize !== "number" || !Number.isInteger(file.byteSize) || file.byteSize < 1 ||
    file.byteSize > (file.kind === "photo" ? 2 * 1024 * 1024 : maxFileBytes) ||
    typeof file.checksumSha256 !== "string" || file.checksumSha256.length !== 64 || !/^[a-f0-9]{64}$/.test(file.checksumSha256) ||
    !timestamp(file.createdAt) || !(file.immutableAt === null || timestamp(file.immutableAt)) ||
    (file.immutableAt !== null && (file.sheetId === null || utcInstant(file.immutableAt) < utcInstant(file.createdAt)))) {
    throw new Error("Invalid file metadata");
  }
  return file as StoredFile;
}
