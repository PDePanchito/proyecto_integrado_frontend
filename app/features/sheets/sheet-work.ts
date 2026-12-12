import { z } from "zod";
import { AppError } from "../../lib/http/errors";
import { sheetId, type ServiceSheet } from "./sheet";
import type { SheetCatalog } from "./sheet-options";

export class SheetInputError extends AppError {
  constructor(message: string) { super("INVALID_INPUT", "guardar el borrador", message); }
}
type Version = ServiceSheet["currentVersion"];
export type SheetWork = Pick<Version, "serviceTypeId" | "checklistVersion" | "answers" | "materials">;
export function sheetWork(version: Version): SheetWork {
  return { serviceTypeId: version.serviceTypeId, checklistVersion: version.checklistVersion,
    answers: version.answers.map(answer => ({ ...answer })), materials: version.materials.map(line => ({ ...line })) };
}
const quantity = z.string().trim().regex(/^\d{1,15}(?:\.\d{1,3})?$/).transform(value => {
  const [whole, fraction = ""] = value.split("."); return `${whole.replace(/^0+(?=\d)/, "")}.${fraction.padEnd(3, "0")}`;
}).refine(value => value !== "0.000");
const workSchema = z.strictObject({ serviceTypeId: z.string().min(1).nullable(), checklistVersion: sheetId.nullable(),
  answers: z.array(z.strictObject({ itemId: z.string().min(1), checked: z.boolean() })),
  materials: z.array(z.strictObject({ itemId: sheetId, unit: z.enum(["UN", "M"]), quantity })) });
export function workPatch(original: Version, input: SheetWork, catalog?: SheetCatalog) {
  const result = workSchema.safeParse(input);
  if (!result.success) throw new SheetInputError("Revisa los materiales: usa cantidades mayores que cero, con punto y hasta tres decimales.");
  const value = result.data;
  if (new Set(value.materials.map(line => line.itemId)).size !== value.materials.length) throw new SheetInputError("Cada material puede agregarse solo una vez.");
  const patch: Partial<SheetWork> = {};
  const changed = (key: keyof SheetWork) => JSON.stringify(value[key]) !== JSON.stringify(original[key]);
  if (changed("serviceTypeId") || changed("checklistVersion") || changed("answers")) {
    const type = catalog?.serviceTypes.find(type => type.id === value.serviceTypeId && type.checklistVersion === value.checklistVersion && type.enabledInProduction);
    if ((value.serviceTypeId === null) !== (value.checklistVersion === null) ||
      (value.serviceTypeId !== null && !type) || new Set(value.answers.map(answer => answer.itemId)).size !== value.answers.length ||
      value.answers.some(answer => !type?.checklist.some(item => item.id === answer.itemId)))
      throw new SheetInputError("El tipo de servicio o checklist no está disponible. Recarga las opciones y revisa la selección.");
    Object.assign(patch, { serviceTypeId: value.serviceTypeId, checklistVersion: value.checklistVersion, answers: value.answers });
  }
  value.materials.sort((a, b) => a.itemId - b.itemId);
  if (changed("materials")) patch.materials = value.materials;
  return patch;
}
