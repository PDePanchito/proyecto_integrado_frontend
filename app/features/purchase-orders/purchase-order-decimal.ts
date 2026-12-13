const pattern = /^(\d+)(?:[.,](\d+))?$/;
const groups = new Intl.NumberFormat("es-CL");
const clp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });

// Returns the canonical API string at the given scale, or null when the text does not fit numeric(18, scale).
// Accepts a comma or a dot as the decimal separator and rejects thousands separators.
export function normalizeDecimal(raw: string, scale: number, allowZero: boolean): string | null {
  const match = pattern.exec(raw.trim());
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, "");
  const fraction = match[2] ?? "";
  if (fraction.length > scale || whole.length > 18 - scale) return null;
  const value = `${whole}.${fraction.padEnd(scale, "0")}`;
  return allowZero || /[1-9]/.test(value) ? value : null;
}

export const normalizeQuantity = (raw: string) => normalizeDecimal(raw, 3, false);
export const normalizeUnitPrice = (raw: string) => normalizeDecimal(raw, 2, true);

export function scaled(value: string, scale: number): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(scale, "0"));
}

export function toDecimal(value: bigint, scale: number): string {
  const digits = value.toString().padStart(scale + 1, "0");
  return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

// Quantity (scale 3) times unit price (scale 2) gives scale 5, the same product PostgreSQL numeric returns.
export function lineAmount(quantity: string, unitPrice: string): bigint {
  return scaled(quantity, 3) * scaled(unitPrice, 2);
}

function split(value: string) {
  const [whole, fraction = ""] = value.split(".");
  const rest = fraction.replace(/0+$/, "");
  return { whole: BigInt(whole), rest: rest ? `,${rest}` : "" };
}

// Pesos with cents always show two decimals ("$1.500,50"), as an amount written with one decimal reads oddly.
export function formatAmount(value: string) {
  const { whole, rest } = split(value);
  return clp.format(whole) + (rest ? rest.padEnd(3, "0") : "");
}

// Stock deltas and count differences arrive signed; BigInt("-0") would drop the sign of "-0.500".
export function formatQuantity(value: string) {
  const sign = value.startsWith("-") || value.startsWith("+") ? value[0] : "";
  const { whole, rest } = split(sign ? value.slice(1) : value);
  const formatted = groups.format(whole) + rest;
  return formatted === "0" ? formatted : sign + formatted;
}
