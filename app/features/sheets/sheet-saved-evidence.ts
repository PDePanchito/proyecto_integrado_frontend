import { captureFields } from "../../lib/http/response-data";
import { decodeFile, isFileId } from "../files/file";
import type { ServiceSheet } from "./sheet";

export function decodeSavedEvidence(body: unknown, current: ServiceSheet) {
  const value = captureFields(body, ["sheetId", "versionId", "revision", "photos", "signature"]);
  if (value.sheetId !== current.id || value.versionId !== current.currentVersionId ||
    !isFileId(value.revision) || !Array.isArray(value.photos)) throw new Error("Invalid evidence projection");
  const photos = value.photos.map(decodeFile), signature = value.signature === null ? null : decodeFile(value.signature);
  if (photos.some((file, index) => file.kind !== "photo" || (index > 0 && photos[index - 1].id >= file.id)) ||
    (signature && (signature.kind !== "signature" || photos.some(file => file.id === signature.id)))) throw new Error("Invalid evidence kinds or order");
  const all = [...photos, ...(signature ? [signature] : [])];
  if (all.some(file => file.jobId !== current.jobId || file.sheetId !== current.currentVersionId ||
    file.uploadedBy !== current.author.id)) throw new Error("Invalid evidence scope");
  // A changed logical revision requires readback before comparing the saved selection.
  if (value.revision === current.version) {
    if (photos.some(file => !current.currentVersion.photoFileIds.includes(file.id)) ||
      (signature && signature.id !== current.currentVersion.signatureFileId) ||
      all.some(file => (file.immutableAt !== null) !== (current.currentVersion.status === "approved"))) throw new Error("Invalid saved evidence");
  }
  return { revision: value.revision, photos, signature,
    missingPhotoIds: current.currentVersion.photoFileIds.filter(id => !photos.some(file => file.id === id)),
    missingSignature: current.currentVersion.signatureFileId !== null && signature === null };
}
