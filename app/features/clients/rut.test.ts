import { expect, it } from "vitest";
import { normalizeRut, rutError } from "./rut";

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
