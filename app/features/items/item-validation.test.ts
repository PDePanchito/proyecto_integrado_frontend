import { expect, it } from "vitest";
import { newItemDraft } from "./item";
import { validateItemCreate, validateItemSearchQuery, validateItemUpdate } from "./item-validation";

it("normalizes itemCode, prices, thresholds and nullable fields on create", () => {
  const result = validateItemCreate({
    itemCode: " art-001 ",
    name: "  Tubo de cobre demo  ",
    unit: "M",
    currentListPrice: "0012500.5",
    minimumStock: "10",
    criticalStock: "3.5",
    location: "  Pasillo A-01  ",
    description: "   ",
  });

  expect(result.errors).toEqual({});
  expect(result.value).toEqual({
    itemCode: "ART-001",
    name: "Tubo de cobre demo",
    unit: "M",
    currentListPrice: "12500.50",
    minimumStock: "10.000",
    criticalStock: "3.500",
    location: "Pasillo A-01",
    description: null,
  });
});

it("allows zero price and defaults empty thresholds to 0.000", () => {
  const result = validateItemCreate({
    ...newItemDraft(),
    itemCode: "ART-002",
    name: "Filtro secador",
    currentListPrice: "0",
    minimumStock: "",
    criticalStock: "",
  });

  expect(result.errors).toEqual({});
  expect(result.value.currentListPrice).toBe("0.00");
  expect(result.value.minimumStock).toBe("0.000");
  expect(result.value.criticalStock).toBe("0.000");
});

it("rejects negative thresholds, commas, and criticalStock above minimumStock without float drift", () => {
  const negative = validateItemCreate({
    ...newItemDraft(),
    itemCode: "ART-002",
    name: "Filtro",
    currentListPrice: "-5",
    minimumStock: "-1",
    criticalStock: "0",
  });
  expect(negative.errors.currentListPrice).toMatch(/no negativo/);
  expect(negative.errors.minimumStock).toMatch(/no negativo/);

  const badOrder = validateItemCreate({
    ...newItemDraft(),
    itemCode: "ART-002",
    name: "Filtro",
    currentListPrice: "6500",
    minimumStock: "5",
    criticalStock: "8",
  });
  expect(badOrder.errors.criticalStock).toMatch(/menor o igual al mínimo/);

  const highPrecision = validateItemCreate({
    ...newItemDraft(),
    itemCode: "ART-003",
    name: "Cañería",
    currentListPrice: "1600",
    minimumStock: "999999999999999.000",
    criticalStock: "999999999999999.001",
  });
  expect(highPrecision.errors.criticalStock).toMatch(/menor o igual al mínimo/);
});

it("rejects invalid itemCode, length limits, and control characters", () => {
  const invalid = validateItemCreate({
    itemCode: "ART 001",
    name: "x".repeat(201),
    unit: "UN",
    currentListPrice: "100.123",
    minimumStock: "1.1234",
    criticalStock: "0",
    location: "L".repeat(81),
    description: "D\u0007esc",
  });

  expect(invalid.errors.itemCode).toMatch(/mayúsculas/);
  expect(invalid.errors.name).toMatch(/200/);
  expect(invalid.errors.currentListPrice).toMatch(/2 decimales/);
  expect(invalid.errors.minimumStock).toMatch(/3 decimales/);
  expect(invalid.errors.location).toMatch(/80/);
  expect(invalid.errors.description).toMatch(/formato/);
});

it("omits itemCode on update validation", () => {
  const result = validateItemUpdate({
    itemCode: "IGNORED",
    name: "Nombre editado",
    unit: "UN",
    currentListPrice: "85000.00",
    minimumStock: "10",
    criticalStock: "5",
    location: "",
    description: "Detalle",
  });
  expect(result.errors).toEqual({});
  expect(result.value).not.toHaveProperty("itemCode");
});

it("validates search query length and control chars using UTF-16 code units", () => {
  expect(validateItemSearchQuery("ART-001")).toBeUndefined();
  expect(validateItemSearchQuery("a".repeat(101))).toMatch(/100/);
  expect(validateItemSearchQuery("🧊".repeat(51))).toMatch(/100/);
  expect(validateItemSearchQuery("a\u0000b")).toMatch(/formato/);

  const emojiName = validateItemCreate({
    ...newItemDraft(),
    itemCode: "ART-004",
    name: "🧊".repeat(101),
    currentListPrice: "100",
  });
  expect(emojiName.errors.name).toMatch(/200/);
});
