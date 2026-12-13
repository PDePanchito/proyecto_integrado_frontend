import { Button, Chip, Disclosure, Label, ListBox, Select } from "@heroui/react";
import { useId, useState, type ReactNode } from "react";

export type ReceivableDocument = {
  id: string;
  documentNumber?: string;
  client: string;
  job?: string;
  amount: string;
  balance: string;
  dueDate: string;
  status: "pending" | "overdue" | "paid";
  payments?: PaymentHistoryItem[];
  paymentCount?: number;
};

type PaymentHistoryItem = { id: string; date: string; amount: string; reference: string; recordedBy: string };

const statusView = {
  pending: { label: "Pendiente", color: "accent" },
  overdue: { label: "Vencido", color: "danger" },
  paid: { label: "Pagado", color: "success" },
} as const;
const filters = ["all", "pending", "overdue", "paid"] as const;
export type ReceivableStatusFilter = (typeof filters)[number];
type RenderHistory = (id: string) => ReactNode;

export function PaymentHistoryItems({ payments, payable }: { payments: PaymentHistoryItem[]; payable?: boolean }) {
  if (!payments.length) {
    return <p className="px-4 py-3 text-sm text-muted">{payable ? "Sin pagos registrados." : "Sin abonos registrados."}</p>;
  }

  return (
    <ul className="grid min-w-0 gap-2 px-4 pt-1 pb-4">
      {payments.map(payment => (
        <li key={payment.id} className="min-w-0 rounded-lg border border-separator bg-background/60 px-3 py-2.5">
          <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 text-sm @min-[40rem]:grid-cols-4">
            <div className="min-w-0 wrap-anywhere">
              <dt className="text-xs text-muted">Fecha</dt>
              <dd>{payment.date}</dd>
            </div>
            <div className="min-w-0 wrap-anywhere">
              <dt className="text-xs text-muted">Monto del {payable ? "pago" : "abono"}</dt>
              <dd className="font-semibold tabular-nums">{payment.amount}</dd>
            </div>
            <div className="min-w-0 wrap-anywhere">
              <dt className="text-xs text-muted">Referencia</dt>
              <dd>{payment.reference}</dd>
            </div>
            <div className="min-w-0 wrap-anywhere">
              <dt className="text-xs text-muted">Responsable</dt>
              <dd>{payment.recordedBy}</dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  );
}

function PaymentHistory({ document, renderHistory, payable }: { document: ReceivableDocument; renderHistory?: RenderHistory; payable?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const count = document.paymentCount ?? document.payments?.length ?? 0;
  if (!renderHistory && count === 0) {
    return <div className="border-t border-separator"><PaymentHistoryItems payable={payable} payments={[]} /></div>;
  }

  const label = `${payable ? "Pagos" : "Abonos"} (${count})`;
  return (
    <Disclosure className="min-w-0 border-t border-separator" isExpanded={expanded} onExpandedChange={setExpanded}>
      <Disclosure.Heading level={4}>
        <Disclosure.Trigger
          aria-label={`${label} ${payable ? "de la factura" : "del documento"} ${document.documentNumber ?? document.id}`}
          className="flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left text-sm font-semibold text-accent hover:bg-default/50"
        >
          {label} <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        {renderHistory ? expanded && renderHistory(document.id) : <PaymentHistoryItems payable={payable} payments={document.payments ?? []} />}
      </Disclosure.Content>
    </Disclosure>
  );
}

type PaymentAction = { onAddPayment?: (id: string) => void };

function ReceivableCard({ document, onAddPayment, renderHistory, payable }: PaymentAction & {
  document: ReceivableDocument; renderHistory?: RenderHistory; payable?: boolean;
}) {
  const headingId = useId();
  const { label, color } = statusView[document.status];

  return (
    <article aria-labelledby={headingId} className="min-w-0 rounded-xl border border-separator bg-surface">
      <div className="grid min-w-0 gap-4 p-4 @min-[50rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @min-[50rem]:items-center">
        <div className="grid min-w-0 gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h3 id={headingId} className="min-w-0 font-semibold wrap-anywhere">{payable ? "Factura" : "Documento"} {document.documentNumber ?? document.id}</h3>
            <Chip color={color} variant="soft" size="sm">{label}</Chip>
          </div>
          <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-sm">
            <dt className="text-muted">{payable ? "Proveedor" : "Cliente"}</dt>
            <dd className="min-w-0 wrap-anywhere">{document.client}</dd>
            {!payable && <>
              <dt className="text-muted">Obra</dt>
              <dd className="min-w-0 wrap-anywhere">{document.job}</dd>
            </>}
          </dl>
        </div>
        <dl className="grid min-w-0 grid-cols-2 gap-3 rounded-lg bg-background px-3 py-2.5 @min-[32rem]:grid-cols-3">
          <div className="min-w-0 wrap-anywhere">
            <dt className="text-xs text-muted">Monto</dt>
            <dd className="text-sm font-medium tabular-nums">{document.amount}</dd>
          </div>
          <div className="min-w-0 wrap-anywhere">
            <dt className="text-xs text-muted">Saldo</dt>
            <dd className="font-semibold text-accent tabular-nums">{document.balance}</dd>
          </div>
          <div className="col-span-2 min-w-0 wrap-anywhere @min-[32rem]:col-span-1">
            <dt className="text-xs text-muted">Vencimiento</dt>
            <dd className="text-sm">{document.dueDate}</dd>
          </div>
        </dl>
      </div>
      {onAddPayment && document.status !== "paid" && (
        <Button className="mx-4 mb-4 min-h-11" variant="secondary"
          aria-label={`Registrar ${payable ? "pago" : "abono"} · ${document.documentNumber ?? document.id} · ${document.client}`}
          onPress={() => onAddPayment(document.id)}>Registrar {payable ? "pago" : "abono"}</Button>
      )}
      <PaymentHistory payable={payable} document={document} renderHistory={renderHistory} />
    </article>
  );
}

export function ReceivableList({ documents, onAddPayment, renderHistory, server, payable }: PaymentAction & {
  payable?: boolean;
  documents: ReceivableDocument[];
  renderHistory?: RenderHistory;
  server?: { filter: ReceivableStatusFilter; onFilterChange: (value: ReceivableStatusFilter) => void; total: number; feedback?: ReactNode };
}) {
  const headingId = useId();
  const [localFilter, setFilter] = useState<ReceivableStatusFilter>("all");
  const filter = server?.filter ?? localFilter;
  const visible = server || filter === "all" ? documents : documents.filter(document => document.status === filter);
  const count = server?.total ?? visible.length;
  const status = count > 0
    ? `${count} ${payable ? (count === 1 ? "factura" : "facturas") : (count === 1 ? "documento" : "documentos")}.`
    : filter === "all"
      ? (payable ? "Aún no hay facturas por pagar." : "Aún no hay documentos por cobrar.")
      : (payable ? "No hay facturas con el estado seleccionado." : "No hay documentos con el estado seleccionado.");

  return (
    <section aria-labelledby={headingId} className="@container grid min-w-0 gap-4">
      <div className="flex min-w-0 flex-col gap-3 @min-[30rem]:flex-row @min-[30rem]:items-end @min-[30rem]:justify-between">
        <h2 id={headingId} className="text-lg font-semibold">{payable ? "Facturas por pagar" : "Documentos de cobro"}</h2>
        <Select
          fullWidth
          className="@min-[30rem]:max-w-56"
          value={filter}
          onChange={key => {
            const selected = filters.find(option => option === key);
            if (selected) (server?.onFilterChange ?? setFilter)(selected);
          }}
        >
          <Label>{payable ? "Estado de la factura" : "Estado del documento"}</Label>
          <Select.Trigger className="min-h-11 border border-(--field-border)">
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {filters.map(option => {
                const label = option === "all" ? "Todos los estados" : statusView[option].label;
                return (
                  <ListBox.Item key={option} id={option} textValue={label}>
                    {label}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                );
              })}
            </ListBox>
          </Select.Popover>
        </Select>
      </div>
      {server?.feedback ?? <p role="status" className={count ? "text-sm text-muted" : "rounded-xl border border-dashed border-(--field-border) p-4 text-sm text-muted"}>
        {status}
      </p>}
      {visible.length > 0 && (
        <ul className="grid min-w-0 gap-3">
          {visible.map(document => <li key={document.id}><ReceivableCard payable={payable} document={document} onAddPayment={onAddPayment} renderHistory={renderHistory} /></li>)}
        </ul>
      )}
    </section>
  );
}
