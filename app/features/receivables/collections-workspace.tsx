import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { AppError } from "../../lib/http/errors";
import { clientSelectorError, listClientsForSelector } from "../clients/client-api";
import { pageSize as clientPageSize } from "../clients/client";
import { createJobsApi } from "../jobs/job-api";
import { jobError } from "../jobs/job-errors";
import { listSuppliers, supplierError } from "../suppliers/supplier-api";
import { useJobRead } from "../jobs/use-job-read";
import { DocumentEntry, type DocumentSubmissionResult, type NewReceivable } from "./document-entry";
import { PaymentEntry, type PaymentSubmission, type PaymentSubmissionResult } from "./payment-entry";
import {
  createReceivable, explainReceivablesApiError, getReceivable, isUncertainReceivablesWrite, listReceivablePayments,
  listReceivables, postReceivablePayment, createPayable, getPayable, listPayables, listPayablePayments, postPayablePayment, type PayableDto, ReceivablesValidationError, type ReceivableDto, type ReceivablePaymentDto,
} from "./receivables-api";
import { PaymentHistoryItems, ReceivableList, type ReceivableStatusFilter } from "./receivable-list";

const pageSize = 20;
const clp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });
const jobsApi = createJobsApi();
const explainError = (error: unknown) => ({ message: explainReceivablesApiError(error) });
const explainPayables = (error: unknown) => ({ message: explainReceivablesApiError(error, true) });
const explainClients = (error: unknown) => ({ message: clientSelectorError(error) });
const explainSuppliers = (error: unknown) => ({ message: supplierError(error) });
const explainJobs = (error: unknown) => ({ message: jobError(error, "query").message });
const hasCode = (error: unknown, ...codes: string[]) => error instanceof AppError && codes.includes(error.code);

function formatClp(amount: string) {
  const [whole, fraction] = amount.split(".");
  return clp.format(BigInt(whole)) + (fraction === "00" ? "" : `,${fraction}`);
}

const formatDate = (date: string) => date.split("-").reverse().join("-");

type FinancialDocument = ReceivableDto | PayableDto;

const partyName = (document: FinancialDocument) => "supplierName" in document ? document.supplierName : document.clientName;

function documentView(document: FinancialDocument) {
  return {
    id: String(document.id), documentNumber: document.documentNumber, client: partyName(document),
    job: "jobName" in document ? document.jobName ?? "Sin obra asociada" : undefined, amount: formatClp(document.amount),
    balance: formatClp(document.balance), dueDate: formatDate(document.dueOn), status: document.status,
    paymentCount: document.paymentCount,
  };
}

function paymentView(payment: ReceivablePaymentDto) {
  return {
    id: String(payment.id), date: formatDate(payment.paidOn), amount: formatClp(payment.amount),
    reference: payment.reference, recordedBy: payment.registeredBy.displayName,
  };
}

async function loadClients(offset: number, signal: AbortSignal) {
  const result = await listClientsForSelector(offset / clientPageSize + 1, signal);
  return {
    ...result,
    items: result.items.map(client => ({ id: String(client.id), label: `${client.legalName} · ${client.rut}` })),
  };
}

async function loadSuppliers(offset: number, signal: AbortSignal) {
  const result = await listSuppliers({ page: offset / clientPageSize + 1, isActive: true }, signal);
  return {
    ...result,
    items: result.items.filter(supplier => supplier.isActive)
      .map(supplier => ({ id: String(supplier.id), label: `${supplier.legalName} · ${supplier.rut}` })),
  };
}

async function loadJobs(clientId: number, offset: number, signal: AbortSignal) {
  const result = await jobsApi.listJobs({ clientId, limit: pageSize, offset }, "finance", signal);
  return {
    ...result,
    items: result.items.map(job => ({ id: String(job.id), label: `${job.jobCode} · ${job.name}` })),
  };
}

function PageControls({ label, offset, limit = pageSize, total, disabled, onPage }: {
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

function usePaymentHistory(id: number, payable: boolean) {
  const [offset, setOffset] = useState(0);
  const request = useMemo(() => (signal: AbortSignal) =>
    (payable ? listPayablePayments : listReceivablePayments)(id, { limit: pageSize, offset, signal }), [id, offset, payable]);
  const history = useJobRead(request, payable ? explainPayables : explainError);
  return { ...history, offset, setOffset };
}

function HistoryPage({ history, payable }: { history: ReturnType<typeof usePaymentHistory>; payable: boolean }) {
  const { read, retry, offset, setOffset } = history;
  return <>
    {read.state === "loading" && <CollectionFeedback state="loading" message={payable ? "Cargando historial de pagos…" : "Cargando historial de abonos…"} />}
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={retry} />}
    {read.state === "ready" && <PaymentHistoryItems payable={payable} payments={read.result.items.map(paymentView)} />}
    <div className="px-4">
      <PageControls label={payable ? "Páginas de pagos" : "Páginas de abonos"} offset={offset}
        total={read.state === "ready" ? read.result.total : undefined} onPage={setOffset} />
    </div>
  </>;
}

function DocumentHistory({ id, payable }: { id: number; payable: boolean }) {
  const history = usePaymentHistory(id, payable);
  return <div className="px-4 pb-4"><HistoryPage payable={payable} history={history} /></div>;
}

function usePendingWrite() {
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  return pending;
}

type LockAction = { onLockedChange: (locked: boolean) => void };

function DocumentRegistration({ onLockedChange, onCreated, payable }: LockAction & {
  onCreated: (document: FinancialDocument) => void; payable: boolean;
}) {
  const [clientId, setClientId] = useState("");
  const [clientOffset, setClientOffset] = useState(0);
  const [jobOffset, setJobOffset] = useState(0);
  const [phase, setPhase] = useState<"editing" | "sending" | "uncertain">("editing");
  const attempt = useRef<{ document: NewReceivable; key: string } | null>(null);
  const pending = usePendingWrite();
  const clientRequest = useMemo(() => (signal: AbortSignal) =>
    (payable ? loadSuppliers : loadClients)(clientOffset, signal), [clientOffset, payable]);
  const clients = useJobRead(clientRequest, payable ? explainSuppliers : explainClients);
  const jobRequest = useMemo(() => !payable && clientId
    ? (signal: AbortSignal) => loadJobs(Number(clientId), jobOffset, signal)
    : undefined, [clientId, jobOffset, payable]);
  const jobs = useJobRead(jobRequest, explainJobs);
  const clientPage = clients.read.state === "ready" ? clients.read.result : undefined;
  const jobPage = jobs.read.state === "ready" ? jobs.read.result : undefined;

  function changeClient(value: string) {
    setClientId(value);
    setJobOffset(0);
  }

  async function submit(document?: NewReceivable): Promise<DocumentSubmissionResult> {
    if (pending.current) return { status: "uncertain" };
    const replaying = attempt.current !== null;
    if (!attempt.current && document) attempt.current = { document, key: crypto.randomUUID() };
    if (!attempt.current) return;

    const controller = new AbortController();
    pending.current = controller;
    setPhase("sending");
    onLockedChange(true);
    try {
      const { document: draft, key } = attempt.current;
      const created = payable ? await createPayable({
        supplierId: draft.clientId, documentNumber: draft.documentNumber, amount: draft.amount, dueOn: draft.dueOn,
      }, key, controller.signal) : await createReceivable(draft, key, controller.signal);
      if (controller.signal.aborted) return;
      attempt.current = null;
      onCreated(created);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isUncertainReceivablesWrite(error, replaying)) {
        setPhase("uncertain");
        return { status: "uncertain" };
      }
      attempt.current = null;
      setPhase("editing");
      onLockedChange(false);
      if (hasCode(error, "CLIENT_INACTIVE", "SUPPLIER_INACTIVE", "NOT_FOUND")) clients.retry();
      if (hasCode(error, "CLIENT_INACTIVE", "NOT_FOUND", "JOB_CLIENT_MISMATCH")) jobs.retry();
      const fields = error instanceof ReceivablesValidationError ? error.fields : undefined;
      return {
        status: "rejected",
        message: payable && hasCode(error, "NOT_FOUND")
          ? "No encontramos una recepción de compra vigente para esta factura y proveedor. Revisa ambos datos antes de intentar nuevamente."
          : explainReceivablesApiError(error, payable),
        fields: payable && fields ? { ...fields, clientId: fields.supplierId } : fields,
        resetSelection: hasCode(error, "CLIENT_INACTIVE", "SUPPLIER_INACTIVE") ? "client"
          : hasCode(error, "JOB_CLIENT_MISMATCH") ? "job" : undefined,
      };
    } finally {
      pending.current = null;
    }
  }

  return <DocumentEntry payable={payable}
      clients={clientPage?.items ?? []}
      onClientChange={changeClient}
      jobs={jobPage?.items ?? []}
      clientPagination={<PageControls label={payable ? "Páginas de proveedores" : "Páginas de clientes"} offset={clientOffset} limit={clientPageSize}
        total={clientPage?.total} onPage={setClientOffset} disabled={phase !== "editing"} />}
      jobPagination={<PageControls label="Páginas de obras" offset={jobOffset}
        total={jobPage?.total} onPage={setJobOffset} disabled={phase !== "editing"} />}
      clientFeedback={clients.read.state === "loading"
        ? <CollectionFeedback state="loading" message={payable ? "Cargando proveedores activos…" : "Cargando clientes activos…"} />
        : clients.read.state === "error"
          ? <CollectionFeedback state="error" message={clients.read.message} onRetry={clients.retry} />
          : clientOffset > 0 && !clientPage?.items.length
            ? <p role="status">No hay {payable ? "proveedores" : "clientes"} en esta página. Vuelve a la página anterior.</p>
            : undefined}
      jobFeedback={clientId && (jobs.read.state === "loading"
        ? <CollectionFeedback state="loading" message="Cargando obras…" />
        : jobs.read.state === "error"
          ? <CollectionFeedback state="error" message={jobs.read.message} onRetry={jobs.retry} />
          : jobOffset > 0 && !jobPage?.items.length
            ? <p role="status">No hay obras en esta página. Vuelve a la página anterior.</p>
            : undefined)}
      sending={phase === "sending"}
      onRetry={phase === "uncertain" ? () => submit() : undefined}
      onSubmit={submit}
    />;
}

function PaymentRegistration({ id, locked, onLockedChange, payable }: LockAction & {
  id: number; locked: boolean; payable: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const awaitingReceipt = useRef(false);
  const pending = usePendingWrite();
  const request = useMemo(() => async (signal: AbortSignal): Promise<FinancialDocument> =>
    (payable ? getPayable : getReceivable)(id, signal), [id, payable]);
  const detail = useJobRead(request, payable ? explainPayables : explainError);
  const history = usePaymentHistory(id, payable);
  const current = detail.read.state === "ready" ? detail.read.result : undefined;

  function refresh() {
    detail.retry();
    history.setOffset(0);
    history.retry();
  }

  async function submit(payment: PaymentSubmission): Promise<PaymentSubmissionResult> {
    if (pending.current) return { status: "uncertain" };
    const controller = new AbortController();
    pending.current = controller;
    try {
      await (payable ? postPayablePayment : postReceivablePayment)(payment, controller.signal);
      if (controller.signal.aborted) return { status: "uncertain" };
      awaitingReceipt.current = false;
      setConfirmed(true);
      refresh();
      return { status: "confirmed" };
    } catch (error) {
      if (controller.signal.aborted) return { status: "uncertain" };
      awaitingReceipt.current = isUncertainReceivablesWrite(error, awaitingReceipt.current);
      if (awaitingReceipt.current) return { status: "uncertain" };
      if (hasCode(error, "PAYMENT_EXCEEDS_BALANCE", "NOT_FOUND", "IDEMPOTENCY_KEY_REUSED")) refresh();
      const fields = error instanceof ReceivablesValidationError
        ? { amount: error.fields.amount, date: error.fields.paidOn, reference: error.fields.reference }
        : undefined;
      return { status: "rejected", message: explainReceivablesApiError(error, payable), fields };
    } finally {
      pending.current = null;
    }
  }

  return <>
    {detail.read.state === "loading" && <CollectionFeedback state="loading" message={payable ? "Cargando saldo de la factura…" : "Cargando saldo del documento…"} />}
    {detail.read.state === "error" && <CollectionFeedback state="error" message={detail.read.message} onRetry={detail.retry} />}
    {current && <p className="font-semibold wrap-anywhere">
      {current.documentNumber} · {partyName(current)} · Saldo {formatClp(current.balance)}
    </p>}
    {!confirmed && current?.status === "paid" && <p role="status">{payable ? "La factura está pagada." : "El documento está pagado."}</p>}
    <section className="@container grid min-w-0 gap-2 rounded-xl border border-separator">
      <h3 className="px-4 pt-3 font-semibold">{payable ? "Historial de pagos" : "Historial de abonos"}</h3>
      <HistoryPage payable={payable} history={history} />
    </section>
    <div hidden={!locked && !confirmed && current?.status === "paid"}>
      <PaymentEntry payable={payable} documentId={String(id)} documentLabel={payable ? "Datos del pago" : "Datos del abono"}
        remainingBalance={current?.balance ?? "0.00"}
        isDisabled={!current || history.read.state !== "ready"}
        onLockedChange={onLockedChange} onSubmit={submit} />
    </div>
  </>;
}

type View = { kind: "list" } | { kind: "new" } | { kind: "payment"; id: number };

export function CollectionsWorkspace({ payable = false }: { payable?: boolean } = {}) {
  const [view, setView] = useState<View>({ kind: "list" });
  const [locked, setLocked] = useState(false);
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<ReceivableStatusFilter>("all");
  const [offset, setOffset] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  const blocker = useBlocker(locked);
  useEffect(() => {
    if (!locked) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [locked]);
  useEffect(() => { if (!locked && blocker.state === "blocked") blocker.reset(); }, [locked, blocker]);
  useLayoutEffect(() => { heading.current?.focus(); }, [view.kind]);

  if (view.kind === "list") {
    return <section className="grid min-w-0 gap-4">
      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">{payable ? "Cuentas por pagar" : "Cuentas por cobrar"}</h2>
      <Button className="min-h-11 justify-self-start" onPress={() => setView({ kind: "new" })}>{payable ? "Nueva factura" : "Nuevo documento"}</Button>
      {notice && <p role="status" className="text-success wrap-anywhere">{notice}</p>}
      <DocumentCollection payable={payable} filter={filter} offset={offset}
        onFilterChange={value => { setFilter(value); setOffset(0); }} onPage={setOffset}
        onAddPayment={id => { setNotice(""); setView({ kind: "payment", id }); }} />
    </section>;
  }

  return <section className="grid min-w-0 gap-4">
    <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">
      {view.kind === "new" ? (payable ? "Nueva factura" : "Nuevo documento") : (payable ? "Registrar pago" : "Registrar abono")}
    </h2>
    <Button variant="secondary" className="min-h-11 justify-self-start"
      isDisabled={locked} onPress={() => setView({ kind: "list" })}>{payable ? "Volver a facturas" : "Volver a documentos"}</Button>
    {blocker.state === "blocked" && <div className="grid justify-items-start gap-2">
      <p role="alert">Confirma el envío antes de salir de {payable ? "Cuentas por pagar" : "Cobros"}.</p>
      <Button variant="secondary" className="min-h-11" onPress={blocker.reset}>Continuar aquí</Button>
    </div>}
    {view.kind === "new"
      ? <DocumentRegistration payable={payable} onLockedChange={setLocked} onCreated={document => {
          setLocked(false);
          setFilter("all");
          setOffset(0);
          setNotice(payable ? `Factura ${document.documentNumber} registrada.` : `Documento ${document.documentNumber} registrado.`);
          setView({ kind: "list" });
        }} />
      : <PaymentRegistration payable={payable} id={view.id} locked={locked} onLockedChange={setLocked} />}
  </section>;
}

function DocumentCollection({ filter, offset, onFilterChange, onPage, onAddPayment, payable }: {
  payable: boolean;
  filter: ReceivableStatusFilter; offset: number; onFilterChange: (value: ReceivableStatusFilter) => void;
  onPage: (offset: number) => void; onAddPayment: (id: number) => void;
}) {
  const request = useMemo(() => async (signal: AbortSignal) => {
    const query = { status: filter === "all" ? undefined : filter, limit: pageSize, offset, signal };
    const result = await (payable ? listPayables : listReceivables)(query);
    return { ...result, items: result.items.map(documentView) };
  }, [filter, offset, payable]);
  const { read, retry } = useJobRead(request, payable ? explainPayables : explainError);
  const page = read.state === "ready" ? read.result : undefined;
  const feedback = read.state === "loading"
    ? <CollectionFeedback state="loading" message={payable ? "Cargando facturas por pagar…" : "Cargando documentos de cobro…"} />
    : read.state === "error"
      ? <CollectionFeedback state="error" message={read.message} onRetry={retry} />
      : offset > 0 && !page?.items.length
        ? <p role="status">No hay {payable ? "facturas" : "documentos"} en esta página. Vuelve a la página anterior.</p>
        : undefined;

  return <>
    <ReceivableList payable={payable} documents={page?.items ?? []}
      server={{ filter, onFilterChange, total: page?.total ?? 0, feedback }}
      renderHistory={id => <DocumentHistory payable={payable} id={Number(id)} />}
      onAddPayment={id => onAddPayment(Number(id))} />
    <PageControls label={payable ? "Páginas de facturas por pagar" : "Páginas de documentos de cobro"} offset={offset} total={page?.total} onPage={onPage} />
  </>;
}
