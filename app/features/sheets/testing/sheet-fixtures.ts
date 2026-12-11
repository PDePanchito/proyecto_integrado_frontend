import type { ServiceSheet, SheetSummary } from "../sheet";

export function sheetFixture(): ServiceSheet {
  const times = { createdAt: "2026-12-11T12:00:00.123456Z", updatedAt: "2026-12-11T12:00:00.123456Z" };
  return { id: 71, jobId: 7, author: { id: 9, displayName: "Técnica demo" }, version: 1, currentVersionId: 501,
    versionIds: [501], ...times, currentVersion: { id: 501, sheetId: 71, number: 1, replacesVersionId: null, status: "draft",
      serviceTypeId: null, checklistVersion: null, answers: [], description: null, hours: null,
      materials: [], photoFileIds: [], signatureFileId: null, submittedAt: null, approvedAt: null, approvalOrigin: null, ...times } };
}
export function summaryFixture(value = sheetFixture()): SheetSummary {
  return { id: value.id, jobId: value.jobId, author: value.author, version: value.version,
    currentVersionId: value.currentVersionId, status: value.currentVersion.status,
    createdAt: value.createdAt, updatedAt: value.updatedAt };
}

export function readySheetFixture(): ServiceSheet {
  const value = sheetFixture();
  Object.assign(value.currentVersion, { serviceTypeId: "demo-service", checklistVersion: 1,
    answers: [{ itemId: "safety", checked: true }], description: "Servicio ficticio comprobado", hours: "0.000",
    photoFileIds: [801, 802, 803], signatureFileId: 804 });
  return value;
}
export function approvedSheetFixture(original = readySheetFixture()): ServiceSheet {
  const at = "2026-12-11T12:10:00.654321Z";
  return { ...original, version: original.version + 1, updatedAt: at, currentVersion: { ...original.currentVersion,
    status: "approved", submittedAt: at, approvedAt: at, approvalOrigin: "automatic", updatedAt: at } };
}
