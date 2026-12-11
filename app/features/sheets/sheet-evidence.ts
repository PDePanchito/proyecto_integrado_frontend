import { decodeFile, type StoredFile } from "../files/file";
import type { ServiceSheet } from "./sheet";
import { SheetInputError } from "./sheet-work";

export type SheetEvidence = { photos: readonly StoredFile[]; signature: StoredFile | null };

// Metadata is a preliminary check. The backend validates storage and binds files
// transactionally to currentVersionId, never to the logical sheet ID.
export function evidencePatch(current: ServiceSheet, evidence: SheetEvidence) {
  function usable(input: StoredFile, kind: "photo" | "signature") {
    let file: StoredFile;
    try { file = decodeFile(input); }
    catch { throw new SheetInputError("Los datos del archivo no son válidos. Vuelve a consultar las evidencias."); }
    if (file.kind !== kind || file.jobId !== current.jobId || file.uploadedBy !== current.author.id ||
      (file.sheetId !== null && file.sheetId !== current.currentVersionId) || file.immutableAt !== null)
      throw new SheetInputError("Selecciona evidencias propias de esta obra, disponibles para esta versión de la hoja.");
    return file.id;
  }
  const photoFileIds = evidence.photos.map(file => usable(file, "photo"));
  const signatureFileId = evidence.signature === null ? null : usable(evidence.signature, "signature");
  if (new Set(photoFileIds).size !== photoFileIds.length || (signatureFileId !== null && photoFileIds.includes(signatureFileId)))
    throw new SheetInputError("Cada evidencia puede seleccionarse solo una vez.");
  // Incomplete drafts are valid. Three photos and a signature are submit rules.
  return { photoFileIds: photoFileIds.sort((a, b) => a - b), signatureFileId };
}
