import { isStoredText } from "../../lib/http/response-data";
import type { BudgetDraft, BudgetVersion } from "./budget-api";
import type { QuoteDraftLine, QuoteLineErrors } from "./quote-lines-editor";
import type { QuoteVersion } from "./quote-versions";

function decimal(raw: string, digits: number, scale: number) {
  const [whole, fraction = "", ...extra] = raw.trim().replace(",", ".").split(".");
  if (!/^\d+$/.test(whole) || whole.length > digits || extra.length ||
      !/^\d*$/.test(fraction) || fraction.length > scale) return undefined;
  return `${whole.replace(/^0+(?=\d)/, "")}.${fraction.padEnd(scale, "0")}`;
}

export function validateDraft(lines: QuoteDraftLine[], discount: string) {
  const parsed: BudgetDraft["lines"] = [];
  const errors: QuoteLineErrors = {};
  for (const { id, kind, description: text, quantity: rawQuantity, unitPrice: rawPrice } of lines) {
    const description = text.trim();
    const quantity = decimal(rawQuantity, 15, 3);
    const unitPrice = decimal(rawPrice, 16, 2);
    const issue: QuoteLineErrors[string] = {};
    if (!isStoredText(description, 500)) issue.description = "Escribe una descripción de hasta 500 caracteres sin caracteres de control.";
    if (!quantity || quantity === "0.000") issue.quantity = "Indica una cantidad mayor que cero, con hasta 15 dígitos enteros y 3 decimales.";
    if (!unitPrice) issue.unitPrice = "Indica un precio de cero o más, con hasta 16 dígitos enteros y 2 decimales.";
    if (Object.keys(issue).length) errors[id] = issue;
    else if (quantity && unitPrice) parsed.push({ kind, description, quantity, unitPrice });
  }
  const percent = decimal(discount.trim() || "0", 3, 2);
  const hundredths = percent === undefined ? undefined : BigInt(percent.replace(".", ""));
  const discountError = hundredths === undefined || hundredths > 10_000n
    ? "Indica un descuento entre 0 y 100, con hasta 2 decimales." : undefined;
  if (discountError || hundredths === undefined || parsed.length !== lines.length || !lines.length || lines.length > 100) {
    return { errors, discountError };
  }
  const discountRate = `${hundredths / 10_000n}.${String(hundredths % 10_000n).padStart(4, "0")}`;
  return { value: { lines: parsed, discountRate }, errors, discountError };
}

export function draftFromVersion({ lines, discountRate }: BudgetVersion): BudgetDraft {
  return { lines: lines.map(({ kind, description, quantity, unitPrice }) => ({ kind, description, quantity, unitPrice })), discountRate };
}

function localizedDecimal(value: string) {
  const [whole, fraction] = value.split(".");
  const significant = fraction?.replace(/0+$/, "");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (significant ? `,${significant}` : "");
}

export function formatPercent(rate: string) {
  const hundredths = BigInt(rate.replace(".", ""));
  return localizedDecimal(`${hundredths / 100n}.${String(hundredths % 100n).padStart(2, "0")}`);
}

export const formatBudgetMoney = (amount: string) => `${localizedDecimal(amount)} CLP`;
export const versionLabel = (value: Pick<BudgetVersion, "number">) => `Versión ${value.number}`;

const dateFormat = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short", hourCycle: "h23",
});

export function toQuoteVersion(value: BudgetVersion): QuoteVersion {
  const { id, status, lines, sentAt, decision } = value;
  return {
    id: String(id), label: versionLabel(value), status,
    ...(decision && {
      actor: `Cuenta #${decision.actorId}`, date: dateFormat.format(new Date(decision.decidedAt)),
      decisionReason: decision.reason ?? undefined,
    }),
    sentDate: sentAt ? dateFormat.format(new Date(sentAt)) : undefined,
    lines: lines.map((line, index) => ({
      ...line, id: String(index), quantity: localizedDecimal(line.quantity),
      unitPrice: formatBudgetMoney(line.unitPrice), lineSubtotal: formatBudgetMoney(line.lineSubtotal),
    })),
    totals: {
      subtotal: formatBudgetMoney(value.subtotal), discount: formatBudgetMoney(value.discountAmount),
      netSubtotal: formatBudgetMoney(value.netSubtotal), tax: formatBudgetMoney(value.vatAmount),
      total: formatBudgetMoney(value.total),
    },
    discountRate: formatPercent(value.discountRate), vatRate: formatPercent(value.vatRate),
  };
}
