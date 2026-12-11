import { withoutControls } from "../clients/rut";
import { scaleDecimalToBigInt } from "./item-validation";

export type StockAlertLevel = "critical" | "low" | "normal";

export type StockAlert = {
  level: StockAlertLevel;
  label: string;
  zeroThresholds: boolean;
};

const itemCodePattern = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;

export function evaluateStockAlert(quantity: string, minimumStock: string, criticalStock: string): StockAlert {
  const qty = scaleDecimalToBigInt(quantity, 3);
  const min = scaleDecimalToBigInt(minimumStock, 3);
  const crit = scaleDecimalToBigInt(criticalStock, 3);

  if (qty <= crit) {
    const zeroThresholds = qty === 0n && min === 0n && crit === 0n;
    return {
      level: "critical",
      label: zeroThresholds ? "Crítico / sin stock" : "Crítico",
      zeroThresholds,
    };
  }
  if (qty <= min) {
    return { level: "low", label: "Bajo", zeroThresholds: false };
  }
  return { level: "normal", label: "Normal", zeroThresholds: false };
}

export function normalizeManualItemCode(raw: string): { code?: string; error?: string } {
  if (!withoutControls(raw)) {
    return { error: "Revisa el formato del código ingresado." };
  }
  const normalized = raw.trim().toUpperCase();
  if (!normalized) {
    return { error: "Ingresa el código del artículo." };
  }
  if (normalized.length > 40) {
    return { error: "Usa como máximo 40 caracteres." };
  }
  if (!itemCodePattern.test(normalized)) {
    return { error: "Usa letras mayúsculas, números, guion o guion bajo (sin espacios, ej. ART-001)." };
  }
  return { code: normalized };
}

export function validateScannedQrText(raw: string): { code?: string; error?: string } {
  const trimmed = raw.trim();
  if (!withoutControls(trimmed)) {
    return { error: "El código QR contiene caracteres no válidos." };
  }
  if (!trimmed || trimmed.length > 40 || !itemCodePattern.test(trimmed)) {
    return { error: "El código QR no corresponde a un código de artículo válido (ej. ART-001)." };
  }
  return { code: trimmed };
}
