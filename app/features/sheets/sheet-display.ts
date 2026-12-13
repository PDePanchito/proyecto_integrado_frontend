import { formatQuantity } from "../purchase-orders/purchase-order-decimal";
import type { SheetVersion } from "./sheet";
import type { SheetOptions } from "./sheet-options";

export const sheetHours = (hours: string | null) => hours === null ? "Sin informar" : formatQuantity(hours);

// Names come from the catalog page loaded with the sheet; an item outside that page keeps its id rather than a guessed name.
export function sheetMaterial(line: SheetVersion["materials"][number], options?: SheetOptions) {
  const item = options?.materials.items.find(option => option.id === line.itemId);
  return `${item ? `${item.name} · ${item.itemCode}` : `Material #${line.itemId}`}: ${formatQuantity(line.quantity)} ${line.unit}`;
}
