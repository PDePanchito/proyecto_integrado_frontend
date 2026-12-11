import type { StockAlert, StockAlertLevel } from "./item-alerts";

const styles: Record<StockAlertLevel, string> = {
  critical: "border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300",
  low: "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300",
  normal: "border-emerald-600/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
};

const prefixes: Record<StockAlertLevel, string> = {
  critical: "!",
  low: "▲",
  normal: "✓",
};

export function StockAlertBadge({ alert }: { alert: StockAlert }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${styles[alert.level]}`}
    >
      <span aria-hidden="true">{prefixes[alert.level]}</span>
      <span>{alert.label}</span>
    </span>
  );
}
