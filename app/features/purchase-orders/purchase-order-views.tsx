import { Button, ScrollShadow } from "@heroui/react";
import { useId, useState, type ReactNode } from "react";
import { LabeledField } from "../../components/labeled-field";
import { formatAmount, formatQuantity } from "./purchase-order-decimal";
import { purchaseOrderPageSize, type PurchaseOrder, type PurchaseOrderSummary } from "./purchase-orders-api";

const timestamp = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short", hourCycle: "h23" });

export const formatDate = (date: string) => date.split("-").reverse().join("-");
export const supplierLabel = (supplier: { supplierCode: string; legalName: string }) =>
  `${supplier.supplierCode} · ${supplier.legalName}`;

export function PageControls({ label, offset, limit = purchaseOrderPageSize, total, disabled, onPage }: {
  label: string; offset: number; limit?: number; total?: number; disabled?: boolean; onPage: (offset: number) => void;
}) {
  const hasNext = total !== undefined && offset + limit < total;
  if (offset === 0 && !hasNext) return null;
  return <nav aria-label={label} className="flex flex-wrap items-center gap-2">
    <span aria-live="polite" className="text-sm text-muted">Página {Math.floor(offset / limit) + 1}</span>
    <Button type="button" variant="secondary" className="min-h-11" isDisabled={disabled || offset === 0}
      onPress={() => onPage(Math.max(0, offset - limit))}>Anterior</Button>
    <Button type="button" variant="secondary" className="min-h-11" isDisabled={disabled || !hasNext}
      onPress={() => onPage(offset + limit)}>Siguiente</Button>
  </nav>;
}

export function SearchField({ label, initial = "", disabled, onSearch }: {
  label: string; initial?: string; disabled?: boolean; onSearch: (q: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const apply = () => onSearch(value.trim());
  return <div className="flex min-w-0 flex-wrap items-end gap-2">
    <div className="min-w-0 flex-1 basis-56">
      <LabeledField label={label} value={value} onChange={setValue} isDisabled={disabled}
        onKeyDown={event => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          apply();
        }} />
    </div>
    <Button type="button" variant="secondary" className="min-h-11" isDisabled={disabled} onPress={apply}>Buscar</Button>
  </div>;
}

export type LineRow = {
  key: string; itemCode: string; itemName: string; unit: string; quantity: string;
  unitPrice?: string; lineAmount?: string; error?: string; action?: ReactNode;
};

export function LinesTable({ caption, rows, total, totalLabel = "Total neto" }: {
  caption: string; rows: LineRow[]; total?: string; totalLabel?: string;
}) {
  const prices = rows.some(row => row.unitPrice !== undefined);
  const actions = rows.some(row => row.action);
  const cell = "px-3 py-2";
  // On narrow screens the price columns sit off to the right: the region takes focus so keyboards can scroll to them.
  return <div className="min-w-0 rounded-xl border border-separator"><ScrollShadow orientation="horizontal" role="region"
    aria-label={caption} tabIndex={0} className="min-w-0 overflow-x-auto rounded-xl focus-visible:outline-2 focus-visible:outline-focus">
    <table className="w-full min-w-[36rem] text-left text-sm">
      <caption className="px-3 pt-3 text-left font-semibold">{caption}</caption>
      <thead className="text-xs text-muted">
        <tr>
          <th scope="col" className={cell}>N.º</th>
          <th scope="col" className={cell}>Artículo</th>
          <th scope="col" className={cell}>Unidad</th>
          <th scope="col" className={`${cell} text-right`}>Cantidad</th>
          {prices && <th scope="col" className={`${cell} text-right`}>Precio unitario neto</th>}
          {prices && <th scope="col" className={`${cell} text-right`}>Monto neto</th>}
          {actions && <th scope="col" className={cell}><span className="sr-only">Acciones</span></th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => <tr key={row.key} className="border-t border-separator align-top">
          <td className={`${cell} tabular-nums`}>{index + 1}</td>
          <td className={`${cell} wrap-anywhere`}>
            {row.itemCode} · {row.itemName}
            {row.error && <p className="text-danger">{row.error}</p>}
          </td>
          <td className={cell}>{row.unit}</td>
          <td className={`${cell} text-right tabular-nums`}>{formatQuantity(row.quantity)}</td>
          {prices && <td className={`${cell} text-right tabular-nums`}>{row.unitPrice && formatAmount(row.unitPrice)}</td>}
          {prices && <td className={`${cell} text-right tabular-nums`}>{row.lineAmount && formatAmount(row.lineAmount)}</td>}
          {actions && <td className={cell}>{row.action}</td>}
        </tr>)}
      </tbody>
      {total !== undefined && <tfoot>
        <tr className="border-t border-separator font-semibold">
          <th scope="row" colSpan={5} className={`${cell} text-right`}>{totalLabel}</th>
          <td className={`${cell} text-right tabular-nums`}>{formatAmount(total)}</td>
          {actions && <td />}
        </tr>
      </tfoot>}
    </table>
  </ScrollShadow></div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0 wrap-anywhere">
    <dt className="text-xs text-muted">{label}</dt>
    <dd>{children}</dd>
  </div>;
}

export function PurchaseOrderDetail({ order }: { order: PurchaseOrder }) {
  return <div className="grid min-w-0 gap-4">
    <dl className="grid min-w-0 gap-x-4 gap-y-3 rounded-xl border border-separator bg-surface p-4 text-sm sm:grid-cols-2">
      <Field label="Número de orden">{order.orderNumber}</Field>
      <Field label="Proveedor">{supplierLabel(order.supplier)}{!order.supplier.isActive && " (inactivo)"}</Field>
      <Field label="Fecha de la orden">{formatDate(order.orderDate)}</Field>
      <Field label="Notas">{order.notes ?? "Sin notas"}</Field>
      <Field label="Registrada por">{order.createdBy.displayName}</Field>
      <Field label="Registrada el">{timestamp.format(new Date(order.createdAt))}</Field>
    </dl>
    <LinesTable caption={`Artículos (${order.lineCount})`} total={order.totalAmount} rows={order.lines.map(line => ({
      key: String(line.lineNumber), itemCode: line.itemCode, itemName: line.itemName, unit: line.unit,
      quantity: line.quantity, unitPrice: line.unitPrice, lineAmount: line.lineAmount,
    }))} />
    {order.totalAmount === undefined
      ? <p className="text-sm text-muted">Bodega no ve precios ni montos de las órdenes.</p>
      : <p className="text-sm text-muted">Montos netos en pesos chilenos, sin IVA. Registrar la orden no cambia el stock.</p>}
  </div>;
}

function OrderCard({ order, onOpen }: { order: PurchaseOrderSummary; onOpen: (id: number) => void }) {
  const headingId = useId();
  return <article aria-labelledby={headingId} className="grid min-w-0 gap-3 rounded-xl border border-separator bg-surface p-4">
    <h3 id={headingId} className="font-semibold wrap-anywhere">Orden {order.orderNumber}</h3>
    <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      <dt className="text-muted">Proveedor</dt>
      <dd className="min-w-0 wrap-anywhere">{supplierLabel(order.supplier)}</dd>
      <dt className="text-muted">Fecha</dt>
      <dd>{formatDate(order.orderDate)}</dd>
      <dt className="text-muted">Artículos</dt>
      <dd>{order.lineCount}</dd>
      {order.totalAmount !== undefined && <>
        <dt className="text-muted">Total neto</dt>
        <dd className="font-semibold tabular-nums">{formatAmount(order.totalAmount)}</dd>
      </>}
    </dl>
    <Button variant="secondary" className="min-h-11 justify-self-start" aria-label={`Ver detalle de la orden ${order.orderNumber}`}
      onPress={() => onOpen(order.id)}>Ver detalle</Button>
  </article>;
}

export function PurchaseOrderCards({ orders, onOpen }: { orders: PurchaseOrderSummary[]; onOpen: (id: number) => void }) {
  return <ul className="grid min-w-0 gap-3">
    {orders.map(order => <li key={order.id}><OrderCard order={order} onOpen={onOpen} /></li>)}
  </ul>;
}
