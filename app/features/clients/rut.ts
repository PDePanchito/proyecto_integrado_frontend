export const withoutControls = (value: string) => [...value].every(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127);

// Legal names can contain dotted numbers, but rarely contain a complete RUT with a verifier.
// Only strip dots from complete RUTs so other searches still match names literally.
export function normalizeRutSearch(trimmedSearch: string): string {
  return /^\d{1,2}\.\d{3}\.\d{3}-[\dkK]$/.test(trimmedSearch)
    ? trimmedSearch.replace(/\./g, "")
    : trimmedSearch;
}

// Match the delivered API: require the hyphen, reject leading zeroes and validate the supplied DV.
export function normalizeRut(input: string): string | null {
  if (!withoutControls(input) || input.trim().length > 32) return null;
  const canonical = input.replace(/[.\s]/g, "").toUpperCase();
  const match = /^([1-9][0-9]{0,7})-([0-9K])$/.exec(canonical);
  if (!match) return null;
  let sum = 0;
  let factor = 2;
  for (const digit of [...match[1]].reverse()) {
    sum += Number(digit) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const remainder = 11 - sum % 11;
  return match[2] === (remainder === 11 ? "0" : remainder === 10 ? "K" : String(remainder)) ? canonical : null;
}
export function rutError(value: string): string | undefined {
  if (!value.trim()) return "Ingresa el RUT.";
  if (!normalizeRut(value)) return "Ingresa un RUT válido con guion y dígito verificador, sin ceros al inicio.";
}
