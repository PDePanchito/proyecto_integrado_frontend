import { z } from "zod";
import { captureFields, checkNameOrder, decodePageProjection } from "../../lib/http/response-data";
import { sheetId } from "./sheet";

const label = z.string().min(1).refine(value => value === value.trim() && !/\p{Cc}/u.test(value));
export const materialOption = z.strictObject({ id: sheetId, itemCode: label, name: label, unit: z.enum(["UN", "M"]) });
const serviceType = z.strictObject({ id: label, label, enabledInProduction: z.boolean(), checklistVersion: sheetId,
  checklist: z.array(z.strictObject({ id: label, label, required: z.boolean() })) });
const catalog = z.strictObject({ catalogVersion: sheetId, serviceTypes: z.array(serviceType), units: z.array(z.enum(["UN", "M"])) });
export type SheetCatalog = z.infer<typeof catalog>;
export type MaterialOption = z.infer<typeof materialOption>;
export type SheetOptions = ReturnType<typeof decodeSheetOptions>;
export function decodeSheetOptions(body: unknown, offset: number) {
  const fields = captureFields(body, ["catalogVersion", "serviceTypes", "units", "materials"]);
  const value = catalog.parse({ catalogVersion: fields.catalogVersion, serviceTypes: fields.serviceTypes, units: fields.units });
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (!unique(value.serviceTypes.map(type => type.id)) || !unique(value.units) || value.units.length !== 2 ||
    value.serviceTypes.some(type => !unique(type.checklist.map(item => item.id)))) throw new Error("Invalid sheet catalog");
  const materials = decodePageProjection(fields.materials, { limit: 20, offset }, Number.MAX_SAFE_INTEGER, item => materialOption.parse(item));
  checkNameOrder(materials.items, item => item.name);
  return { ...value, materials };
}
export function catalogFingerprint(value: SheetCatalog) {
  return JSON.stringify({ catalogVersion: value.catalogVersion, serviceTypes: value.serviceTypes, units: value.units });
}
