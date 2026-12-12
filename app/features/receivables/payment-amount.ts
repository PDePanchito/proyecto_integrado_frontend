export function normalizePositiveClp(raw: string): string | null {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(raw.trim());
  if (!match) return null;

  const whole = match[1].replace(/^0+(?=\d)/, "");
  const fraction = (match[2] ?? "").padEnd(2, "0");
  if (whole.length > 16 || (whole === "0" && fraction === "00")) return null;

  return `${whole}.${fraction}`;
}

export function exceedsClpBalance(amount: string, canonicalBalance: string): boolean {
  return !/^(?:0|[1-9]\d{0,15})\.\d{2}$/.test(canonicalBalance) ||
    BigInt(amount.replace(".", "")) > BigInt(canonicalBalance.replace(".", ""));
}
