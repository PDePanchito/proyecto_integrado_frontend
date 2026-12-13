import { expect, it } from "vitest";
import { formatAmount, formatQuantity, lineAmount, normalizeQuantity, normalizeUnitPrice, toDecimal } from "./purchase-order-decimal";

it("normalizes quantities to three decimals with a comma or a dot", () => {
  expect(normalizeQuantity("24")).toBe("24.000");
  expect(normalizeQuantity(" 12,5 ")).toBe("12.500");
  expect(normalizeQuantity("0.125")).toBe("0.125");
  expect(normalizeQuantity("007")).toBe("7.000");
  expect(normalizeQuantity("999999999999999")).toBe("999999999999999.000");
});

it("rejects zero, extra decimals, signs, grouping and oversized quantities", () => {
  for (const raw of ["", "0", "0,000", "1,2345", "-1", "+1", "1.000.000", "1 000", "1e3", "1,", ",5", "1000000000000000"]) {
    expect(normalizeQuantity(raw), raw).toBeNull();
  }
});

it("normalizes unit prices to two decimals and accepts a zero price", () => {
  expect(normalizeUnitPrice("0")).toBe("0.00");
  expect(normalizeUnitPrice("1990,5")).toBe("1990.50");
  expect(normalizeUnitPrice("3500")).toBe("3500.00");
  expect(normalizeUnitPrice("15.000")).toBeNull();
  expect(normalizeUnitPrice("10000000000000000")).toBeNull();
});

it("multiplies exactly at scale five and formats Chilean pesos without losing decimals", () => {
  const amount = lineAmount("12.500", "1990.50");
  expect(toDecimal(amount, 5)).toBe("24881.25000");
  expect(toDecimal(lineAmount("0.001", "0.01"), 5)).toBe("0.00001");
  expect(toDecimal(lineAmount("999999999999999.999", "9999999999999999.99"), 5))
    .toBe("9999999999999999980000000000000.00001");
  expect(formatAmount("38881.25000")).toBe("$38.881,25");
  expect(formatAmount("14000.00000")).toBe("$14.000");
  expect(formatAmount("1500.50")).toBe("$1.500,50");
  expect(formatAmount("0.00001")).toBe("$0,00001");
  expect(formatQuantity("1000.000")).toBe("1.000");
  expect(formatQuantity("12.500")).toBe("12,5");
  expect(formatQuantity("-1500.250")).toBe("-1.500,25");
  expect(formatQuantity("+2.000")).toBe("+2");
  expect(formatQuantity("-0.500")).toBe("-0,5");
  expect(formatQuantity("-0.000")).toBe("0");
});
