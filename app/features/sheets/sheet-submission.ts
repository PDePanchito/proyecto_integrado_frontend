import { utcInstant } from "../../lib/http/response-data";
import { decodeSheet, type ServiceSheet, type SheetScope } from "./sheet";
import type { SheetCatalog } from "./sheet-options";

export function submissionIssues(sheet: ServiceSheet, catalog?: SheetCatalog): string[] {
  const value = sheet.currentVersion, issues: string[] = [];
  const type = catalog?.serviceTypes.find(type => type.id === value.serviceTypeId && type.checklistVersion === value.checklistVersion && type.enabledInProduction);
  if (!catalog) issues.push("Espera a que se comprueben las opciones del servicio.");
  else if (!type) issues.push("Selecciona y guarda un tipo de servicio habilitado con su checklist vigente.");
  if (type) for (const item of type.checklist) {
    if (item.required && !value.answers.some(answer => answer.itemId === item.id && answer.checked)) issues.push(`Completa el checklist: ${item.label}.`);
  }
  if (!value.description?.trim()) issues.push("Agrega y guarda la descripción del trabajo.");
  if (value.hours === null) issues.push("Informa y guarda las horas trabajadas.");
  const savedPhotos = value.photoFileIds.length;
  const missingPhotos = 3 - savedPhotos;
  if (missingPhotos > 0) {
    const requirement = missingPhotos === 1 ? "Falta 1 foto." : `Faltan ${missingPhotos} fotos.`;
    issues.push(`${requirement} Guardaste ${savedPhotos} de 3.`);
  }
  if (!value.signatureFileId) issues.push("Agrega y guarda la firma del cliente.");
  return issues;
}
export function decodeApproval(body: unknown, scope: SheetScope, original: ServiceSheet): ServiceSheet {
  const value = decodeSheet(body, scope, original.id), next = value.currentVersion, previous = original.currentVersion;
  const changed = ["status", "updatedAt", "submittedAt", "approvedAt", "approvalOrigin"];
  if (next.status !== "approved" || value.version !== original.version + 1 || value.currentVersionId !== original.currentVersionId ||
    JSON.stringify(value.versionIds) !== JSON.stringify(original.versionIds) || value.author.id !== original.author.id ||
    utcInstant(value.createdAt) !== utcInstant(original.createdAt) || utcInstant(value.updatedAt) < utcInstant(original.updatedAt) ||
    utcInstant(next.updatedAt) < utcInstant(previous.updatedAt) || utcInstant(value.updatedAt) !== utcInstant(next.updatedAt) ||
    Object.entries(previous).some(([key, data]) => !changed.includes(key) && JSON.stringify(data) !== JSON.stringify(next[key as keyof typeof next])))
    throw new Error("Invalid approval receipt");
  return value;
}
export function submissionValidation(body: unknown): string | undefined {
  if (!body || typeof body !== "object" || !("details" in body) || !Array.isArray(body.details)) return;
  const messages = new Set<string>();
  for (const detail of body.details.slice(0, 100)) {
    if (!detail || typeof detail !== "object" || typeof detail.field !== "string" ||
      !["REQUIRED", "INVALID_TYPE", "INVALID_FORMAT", "OUT_OF_RANGE", "DUPLICATE", "UNEXPECTED_PARAMETER"].includes(detail.code)) continue;
    const field = detail.field;
    if (/^photoFileIds(?:\.\d+)?$/.test(field)) messages.add("Agrega al menos tres fotos válidas y guarda su selección.");
    else if (field === "signatureFileId") messages.add("Agrega la firma del cliente y guarda su selección.");
    else if (/^answers(?:\.\d+(?:\.(?:itemId|checked))?)?$/.test(field)) messages.add("Completa los campos requeridos del checklist y guarda el borrador.");
    else if (["serviceTypeId", "checklistVersion"].includes(field)) messages.add("Revisa el tipo de servicio y la versión del checklist.");
    else if (field === "description") messages.add("Revisa y guarda la descripción del trabajo.");
    else if (field === "hours") messages.add("Revisa y guarda las horas trabajadas.");
    else if (/^materials(?:\.\d+(?:\.(?:itemId|unit|quantity))?)?$/.test(field)) messages.add("Revisa que los materiales sigan activos y tengan unidad y cantidad válidas.");
  }
  return messages.size ? [...messages].join(" ") : undefined;
}
