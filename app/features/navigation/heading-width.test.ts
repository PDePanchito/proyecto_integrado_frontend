import { expect, it } from "vitest";
import { estimateLongestWordEm } from "./heading-width";

it.each([
  ["Obra", 2.03, true],
  ["Clientes", 3.46, true],
  ["Acceso restringido", 4.60, true],
  ["Movimientos", 5.55, false],
  ["Correcciones", 5.65, false],
  ["Registros autorizados", 5.02, false],
  ["Búsqueda por QR", 4.27, true],
] as const)("estimates %s against the 283px card at 60px", (title, measuredEm, fits) => {
  const estimatedEm = estimateLongestWordEm(title);
  expect(estimatedEm).toBeGreaterThanOrEqual(measuredEm);
  expect(estimatedEm).toBeLessThan(measuredEm * 1.04);
  expect(estimatedEm * 60 <= 283).toBe(fits);
});

it("picks the widest word rather than the word with the most letters", () => {
  expect(estimateLongestWordEm("iiiiiiii\tWWWW  a")).toBe(estimateLongestWordEm("WWWW"));
});

it("has a positive divisor for empty or whitespace-only titles", () => {
  expect(estimateLongestWordEm("")).toBe(1);
  expect(estimateLongestWordEm(" \t\n")).toBe(1);
});

it("assigns a conservative advance to unlisted digits and symbols", () => {
  expect(estimateLongestWordEm("9◆😀")).toBeGreaterThanOrEqual(3 * 1.25);
});

it("estimates precomposed and decomposed accents consistently", () => {
  expect(estimateLongestWordEm("Búsqueda")).toBe(estimateLongestWordEm("Bu\u0301squeda"));
  expect(estimateLongestWordEm("ÁÑ")).toBe(estimateLongestWordEm("AN"));
});
