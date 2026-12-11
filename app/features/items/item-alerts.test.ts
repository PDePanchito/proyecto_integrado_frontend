import { expect, it } from "vitest";
import {
  evaluateStockAlert,
  normalizeManualItemCode,
  validateScannedQrText,
} from "./item-alerts";

it("evaluates critical, low, normal, equality, zero, and high-precision thresholds using <=", () => {
  expect(evaluateStockAlert("4.999", "10.000", "5.000")).toEqual({
    level: "critical",
    label: "Crítico",
    zeroThresholds: false,
  });
  expect(evaluateStockAlert("5.000", "10.000", "5.000")).toEqual({
    level: "critical",
    label: "Crítico",
    zeroThresholds: false,
  });
  expect(evaluateStockAlert("5.001", "10.000", "5.000")).toEqual({
    level: "low",
    label: "Bajo",
    zeroThresholds: false,
  });
  expect(evaluateStockAlert("9.999", "10.000", "5.000")).toEqual({
    level: "low",
    label: "Bajo",
    zeroThresholds: false,
  });
  expect(evaluateStockAlert("10.000", "10.000", "5.000")).toEqual({
    level: "low",
    label: "Bajo",
    zeroThresholds: false,
  });
  expect(evaluateStockAlert("10.001", "10.000", "5.000")).toEqual({
    level: "normal",
    label: "Normal",
    zeroThresholds: false,
  });

  // Equal thresholds prioritize critical.
  expect(evaluateStockAlert("5.000", "5.000", "5.000")).toEqual({
    level: "critical",
    label: "Crítico",
    zeroThresholds: false,
  });

  // All zeroes still triggers "Crítico / sin stock".
  expect(evaluateStockAlert("0.000", "0.000", "0.000")).toEqual({
    level: "critical",
    label: "Crítico / sin stock",
    zeroThresholds: true,
  });

  // Positive thresholds with zero stock shows Crítico (not zeroThresholds).
  expect(evaluateStockAlert("0.000", "10.000", "5.000")).toEqual({
    level: "critical",
    label: "Crítico",
    zeroThresholds: false,
  });

  // High-precision 15+3 decimals without JS float rounding drift.
  expect(evaluateStockAlert("999999999999999.000", "999999999999999.001", "999999999999998.999")).toEqual({
    level: "low",
    label: "Bajo",
    zeroThresholds: false,
  });
  expect(evaluateStockAlert("999999999999999.002", "999999999999999.001", "999999999999998.999")).toEqual({
    level: "normal",
    label: "Normal",
    zeroThresholds: false,
  });
});

it("normalizes manual itemCode entries and rejects invalid codes", () => {
  expect(normalizeManualItemCode("  art-001  ")).toEqual({ code: "ART-001" });
  expect(normalizeManualItemCode("   ")).toEqual({ error: "Ingresa el código del artículo." });
  expect(normalizeManualItemCode("A".repeat(41))).toEqual({ error: "Usa como máximo 40 caracteres." });
  expect(normalizeManualItemCode("ART 001")).toMatchObject({ error: expect.stringMatching(/mayúsculas/) });
  expect(normalizeManualItemCode("ART\u0007-1")).toMatchObject({ error: expect.stringMatching(/formato/) });
});

it("accepts plain-text itemCode QRs and rejects URLs, JSON, or malformed QR strings", () => {
  expect(validateScannedQrText("ART-001")).toEqual({ code: "ART-001" });
  expect(validateScannedQrText(" ART-002 \n")).toEqual({ code: "ART-002" });
  expect(validateScannedQrText("https://omega.example/items/101")).toMatchObject({ error: expect.stringMatching(/no corresponde/) });
  expect(validateScannedQrText('{"itemCode":"ART-001"}')).toMatchObject({ error: expect.stringMatching(/no corresponde/) });
  expect(validateScannedQrText("   ")).toMatchObject({ error: expect.stringMatching(/no corresponde/) });
});
