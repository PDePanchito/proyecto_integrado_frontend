import { withoutControls } from "../clients/rut";
import type { ItemCreateInput, ItemDraft, ItemUnit, ItemUpdateInput } from "./item";

const itemCodePattern = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;

function parseDecimal(raw: string, scale: 2 | 3, { required, defaultValue }: { required: boolean; defaultValue?: string }) {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (required) return { error: "Completa este campo." };
    return { value: defaultValue ?? "0".padEnd(scale + 2, "0") };
  }
  if (!withoutControls(raw) || !/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return { error: "Ingresa un número no negativo con punto decimal (sin signos ni comas)." };
  }
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > scale) {
    return { error: `Usa como máximo ${scale} decimales.` };
  }
  if (whole.replace(/^0+/, "").length > 18 - scale) {
    return { error: "El valor supera el límite permitido." };
  }
  const normalizedWhole = whole.replace(/^0+(?=\d)/, "");
  return { value: `${normalizedWhole}.${fraction.padEnd(scale, "0")}` };
}

export function scaleDecimalToBigInt(normalized: string, scale: 2 | 3): bigint {
  const [whole, fraction = ""] = normalized.split(".");
  return BigInt(whole + fraction.padEnd(scale, "0"));
}

function validateSharedFields(draft: ItemDraft) {
  const errors: Record<string, string> = {};

  function text(path: string, raw: string, max: number, required: boolean) {
    if (!withoutControls(raw)) {
      errors[path] = "Revisa el formato de este campo.";
      return null;
    }
    const trimmed = raw.trim();
    if (required && !trimmed) {
      errors[path] = "Completa este campo.";
      return null;
    }
    if ([...trimmed].length > max) {
      errors[path] = `Usa como máximo ${max} caracteres.`;
      return null;
    }
    return trimmed || null;
  }

  const name = text("name", draft.name, 200, true) ?? "";
  const unit: ItemUnit = draft.unit === "UN" || draft.unit === "M" ? draft.unit : "UN";
  if (draft.unit !== "UN" && draft.unit !== "M") {
    errors.unit = "Selecciona la unidad de medida (UN o M).";
  }

  const price = parseDecimal(draft.currentListPrice, 2, { required: true });
  if (price.error) errors.currentListPrice = price.error;

  const minStock = parseDecimal(draft.minimumStock, 3, { required: false, defaultValue: "0.000" });
  if (minStock.error) errors.minimumStock = minStock.error;

  const critStock = parseDecimal(draft.criticalStock, 3, { required: false, defaultValue: "0.000" });
  if (critStock.error) errors.criticalStock = critStock.error;

  if (!minStock.error && !critStock.error && minStock.value && critStock.value) {
    if (scaleDecimalToBigInt(critStock.value, 3) > scaleDecimalToBigInt(minStock.value, 3)) {
      errors.criticalStock = "El stock crítico debe ser menor o igual al mínimo.";
    }
  }

  const location = text("location", draft.location, 80, false);
  const description = text("description", draft.description, 500, false);

  return {
    errors,
    shared: {
      name,
      unit,
      currentListPrice: price.value ?? "",
      minimumStock: minStock.value ?? "0.000",
      criticalStock: critStock.value ?? "0.000",
      location,
      description,
    },
  };
}

export function validateItemCreate(draft: ItemDraft): { value: ItemCreateInput; errors: Record<string, string> } {
  const { errors: sharedErrors, shared } = validateSharedFields(draft);
  const errors: Record<string, string> = {};

  const rawCode = draft.itemCode;
  let itemCode = "";
  if (!withoutControls(rawCode)) {
    errors.itemCode = "Revisa el formato de este campo.";
  } else {
    itemCode = rawCode.trim().toUpperCase();
    if (!itemCode) {
      errors.itemCode = "Completa este campo.";
    } else if (itemCode.length > 40) {
      errors.itemCode = "Usa como máximo 40 caracteres.";
    } else if (!itemCodePattern.test(itemCode)) {
      errors.itemCode = "Usa letras mayúsculas, números, guion o guion bajo (sin espacios, ej. ART-001).";
    }
  }

  return {
    value: { itemCode, ...shared },
    errors: { ...errors, ...sharedErrors },
  };
}

export function validateItemUpdate(draft: ItemDraft): { value: ItemUpdateInput; errors: Record<string, string> } {
  const { errors, shared } = validateSharedFields(draft);
  return { value: shared, errors };
}

export function validateItemSearchQuery(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!withoutControls(raw)) return "Revisa el formato del texto de búsqueda.";
  if ([...trimmed].length > 100) return "Usa un texto de búsqueda de hasta 100 caracteres.";
  return undefined;
}
