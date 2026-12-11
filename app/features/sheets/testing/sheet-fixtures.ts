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
