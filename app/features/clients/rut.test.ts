import { expect, it } from "vitest";
import { normalizeRut, normalizeRutSearch, rutError } from "./rut";

it.each([
  ["66.666.666-6", "66666666-6"],
  ["6.666.666-K", "6666666-K"],
  ["6.666.666-k", "6666666-k"],
  ["12.345.678-9", "12345678-9"],
])("normalizes dotted RUT search %s", (value, expected) => {
  expect(normalizeRutSearch(value)).toBe(expected);
});

it.each([
  "", " ", " 66.666.666-6 ", "66666666-6", "66 666 666-6", "Frío S.A.", "Empresa 1.000 Ltda",
  "12.345.678", "1.234.567", "1.000", "1.234", "123.456", "66.666.666-", "66 .666.666-6",
  "66.666.666-6 ", "66.666.666-66",
  "1.5", "12.34", "66.66.666-6", "66..666", "66.666.", "123.456.789-0", "66.666.666-X", "66.\t666.666-6",
])("leaves nonmatching or untrimmed RUT search %j unchanged", value => {
  expect(normalizeRutSearch(value)).toBe(value);
});

it.each([
  ["77.777.777-7", "77777777-7"], ["12345678-5", "12345678-5"], ["12 345 678-5", "12345678-5"],
  [" 6.000.000-k ", "6000000-K"], ["10.000.004-0", "10000004-0"], ["1-9", "1-9"], ["12..345.678-5", "12345678-5"],
])("normalizes RUT %s according to the delivered API", (value, canonical) => {
  expect(normalizeRut(value)).toBe(canonical); expect(rutError(value)).toBeUndefined();
});
it.each([
  "", " ", "0-0", "00000000-0", "06000000-K", "123456785", "12345678", "77777777-8", "12345678-K",
  "12-345-678-5", "-12345678-5", "rut:12345678-5", "12345678-5xyz", "１２３４５６７８-5", "12345678–5",
  "123456789-2", "1e7-8", "<script>12345678-5</script>", "\t77777777-7", "77777777-7\n", "77777777-7\u007f", ".".repeat(23) + "77777777-7",
])("rejects invalid or oversized RUT %s", value => {
  expect(normalizeRut(value)).toBeNull(); expect(rutError(value)).toBeTruthy();
});
