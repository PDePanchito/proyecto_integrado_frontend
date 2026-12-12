import { Button } from "@heroui/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { AppError } from "../../lib/http/errors";
import { clientSelectorError, listClientsForSelector } from "../clients/client-api";
import { pageSize as clientPageSize } from "../clients/client";
import { createJobsApi } from "../jobs/job-api";
import { jobError } from "../jobs/job-errors";
import { useJobRead } from "../jobs/use-job-read";
import { DocumentEntry, type DocumentSubmissionResult, type NewReceivable } from "./document-entry";
import { PaymentEntry, type PaymentSubmission, type PaymentSubmissionResult } from "./payment-entry";
import {
  createReceivable, explainReceivablesApiError, getReceivable, isUncertainReceivablesWrite, listReceivablePayments,
  listReceivables, postReceivablePayment, ReceivablesValidationError, type ReceivableDto, type ReceivablePaymentDto,
} from "./receivables-api";
import { PaymentHistoryItems, ReceivableList, type ReceivableStatusFilter } from "./receivable-list";

const pageSize = 20;
const clp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });
const jobsApi = createJobsApi();
const explainError = (error: unknown) => ({ message: explainReceivablesApiError(error) });
const explainClients = (error: unknown) => ({ message: clientSelectorError(error) });
const explainJobs = (error: unknown) => ({ message: jobError(error, "query").message });
const hasCode = (error: unknown, ...codes: string[]) => error instanceof AppError && codes.includes(error.code);

function formatClp(amount: string) {
  const [whole, fraction] = amount.split(".");
  return clp.format(BigInt(whole)) + (fraction === "00" ? "" : `,${fraction}`);
}

const formatDate = (date: string) => date.split("-").reverse().join("-");

function documentView(document: ReceivableDto) {
  return {
    id: String(document.id), documentNumber: document.documentNumber, client: document.clientName,
    job: document.jobName ?? "Sin obra asociada", amount: formatClp(document.amount),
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

function usePaymentHistory(id: number) {
  const [offset, setOffset] = useState(0);
  const request = useMemo(() => (signal: AbortSignal) => listReceivablePayments(id, { limit: pageSize, offset, signal }), [id, offset]);
  const history = useJobRead(request, explainError);
  return { ...history, offset, setOffset };
}

function HistoryPage({ history }: { history: ReturnType<typeof usePaymentHistory> }) {
  const { read, retry, offset, setOffset } = history;
  return <>
    {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando historial de abonos…" />}
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={retry} />}
    {read.state === "ready" && <PaymentHistoryItems payments={read.result.items.map(paymentView)} />}
    <div className="px-4">
      <PageControls label="Páginas de abonos" offset={offset}
        total={read.state === "ready" ? read.result.total : undefined} onPage={setOffset} />
    </div>
  </>;
}

function DocumentHistory({ id }: { id: number }) {
  const history = usePaymentHistory(id);
  return <div className="px-4 pb-4"><HistoryPage history={history} /></div>;
}

type LockAction = { onLockedChange: (locked: boolean) => void };

function DocumentRegistration({ onLockedChange, onCreated }: LockAction & { onCreated: (document: ReceivableDto) => void }) {
  const [clientId, setClientId] = useState("");
  const [clientOffset, setClientOffset] = useState(0);
  const [jobOffset, setJobOffset] = useState(0);
  const [phase, setPhase] = useState<"editing" | "sending" | "uncertain">("editing");
  const attempt = useRef<{ document: NewReceivable; key: string } | null>(null);
  const sending = useRef(false);
  const clientRequest = useMemo(() => (signal: AbortSignal) => loadClients(clientOffset, signal), [clientOffset]);
  const clients = useJobRead(clientRequest, explainClients);
  const jobRequest = useMemo(() => clientId
    ? (signal: AbortSignal) => loadJobs(Number(clientId), jobOffset, signal)
    : undefined, [clientId, jobOffset]);
  const jobs = useJobRead(jobRequest, explainJobs);
  const clientPage = clients.read.state === "ready" ? clients.read.result : undefined;
  const jobPage = jobs.read.state === "ready" ? jobs.read.result : undefined;

  function changeClient(value: string) {
    setClientId(value);
    setJobOffset(0);
  }

  async function submit(document?: NewReceivable): Promise<DocumentSubmissionResult> {
    if (sending.current) return { status: "uncertain" };
    const replaying = attempt.current !== null;
    if (!attempt.current && document) attempt.current = { document, key: crypto.randomUUID() };
    if (!attempt.current) return;

    sending.current = true;
    setPhase("sending");
    onLockedChange(true);
    try {
      const created = await createReceivable(attempt.current.document, attempt.current.key);
      attempt.current = null;
      onCreated(created);
    } catch (error) {
      if (isUncertainReceivablesWrite(error, replaying)) {
        setPhase("uncertain");
        return { status: "uncertain" };
      }
      attempt.current = null;
      setPhase("editing");
      onLockedChange(false);
      if (hasCode(error, "CLIENT_INACTIVE", "NOT_FOUND")) clients.retry();
      if (hasCode(error, "CLIENT_INACTIVE", "NOT_FOUND", "JOB_CLIENT_MISMATCH")) jobs.retry();
      return {
        status: "rejected", message: explainReceivablesApiError(error),
        fields: error instanceof ReceivablesValidationError ? error.fields : undefined,
        resetSelection: hasCode(error, "CLIENT_INACTIVE") ? "client"
          : hasCode(error, "JOB_CLIENT_MISMATCH") ? "job" : undefined,
      };
    } finally {
      sending.current = false;
    }
  }

  return <DocumentEntry
      clients={clientPage?.items ?? []}
      onClientChange={changeClient}
      jobs={jobPage?.items ?? []}
      clientPagination={<PageControls label="Páginas de clientes" offset={clientOffset} limit={clientPageSize}
        total={clientPage?.total} onPage={setClientOffset} disabled={phase !== "editing"} />}
      jobPagination={<PageControls label="Páginas de obras" offset={jobOffset}
        total={jobPage?.total} onPage={setJobOffset} disabled={phase !== "editing"} />}
      clientFeedback={clients.read.state === "loading"
        ? <CollectionFeedback state="loading" message="Cargando clientes activos…" />
        : clients.read.state === "error"
          ? <CollectionFeedback state="error" message={clients.read.message} onRetry={clients.retry} />
          : clientOffset > 0 && !clientPage?.items.length
            ? <p role="status">No hay clientes en esta página. Vuelve a la página anterior.</p>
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

function PaymentRegistration({ id, locked, onLockedChange }: LockAction & { id: number; locked: boolean }) {
  const [confirmed, setConfirmed] = useState(false);
  const awaitingReceipt = useRef(false);
  const request = useMemo(() => (signal: AbortSignal) => getReceivable(id, signal), [id]);
  const detail = useJobRead(request, explainError);
  const history = usePaymentHistory(id);
  const current = detail.read.state === "ready" ? detail.read.result : undefined;

  function refresh() {
    detail.retry();
    history.setOffset(0);
    history.retry();
  }

  async function submit(payment: PaymentSubmission): Promise<PaymentSubmissionResult> {
    try {
      await postReceivablePayment(payment);
      awaitingReceipt.current = false;
      setConfirmed(true);
      refresh();
      return { status: "confirmed" };
    } catch (error) {
      awaitingReceipt.current = isUncertainReceivablesWrite(error, awaitingReceipt.current);
      if (awaitingReceipt.current) return { status: "uncertain" };
      if (hasCode(error, "PAYMENT_EXCEEDS_BALANCE", "NOT_FOUND", "IDEMPOTENCY_KEY_REUSED")) refresh();
      const fields = error instanceof ReceivablesValidationError
        ? { amount: error.fields.amount, date: error.fields.paidOn, reference: error.fields.reference }
        : undefined;
      return { status: "rejected", message: explainReceivablesApiError(error), fields };
    }
  }

  return <>
    {detail.read.state === "loading" && <CollectionFeedback state="loading" message="Cargando saldo del documento…" />}
    {detail.read.state === "error" && <CollectionFeedback state="error" message={detail.read.message} onRetry={detail.retry} />}
    {current && <p className="font-semibold wrap-anywhere">
      {current.documentNumber} · {current.clientName} · Saldo {formatClp(current.balance)}
    </p>}
    {!confirmed && current?.status === "paid" && <p role="status">El documento está pagado.</p>}
    <section className="@container grid min-w-0 gap-2 rounded-xl border border-separator">
      <h3 className="px-4 pt-3 font-semibold">Historial de abonos</h3>
      <HistoryPage history={history} />
    </section>
    <div hidden={!locked && !confirmed && current?.status === "paid"}>
      <PaymentEntry documentId={String(id)} documentLabel="Datos del abono"
        remainingBalance={current?.balance ?? "0.00"}
        isDisabled={!current || history.read.state !== "ready"}
        onLockedChange={onLockedChange} onSubmit={submit} />
    </div>
  </>;
}

type View = { kind: "list" } | { kind: "new" } | { kind: "payment"; id: number };

export function CollectionsWorkspace() {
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
      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">Cuentas por cobrar</h2>
      <Button className="min-h-11 justify-self-start" onPress={() => setView({ kind: "new" })}>Nuevo documento</Button>
      {notice && <p role="status" className="text-success wrap-anywhere">{notice}</p>}
      <DocumentCollection filter={filter} offset={offset}
        onFilterChange={value => { setFilter(value); setOffset(0); }} onPage={setOffset}
        onAddPayment={id => { setNotice(""); setView({ kind: "payment", id }); }} />
    </section>;
  }

  return <section className="grid min-w-0 gap-4">
    <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">
      {view.kind === "new" ? "Nuevo documento" : "Registrar abono"}
    </h2>
    <Button variant="secondary" className="min-h-11 justify-self-start"
      isDisabled={locked} onPress={() => setView({ kind: "list" })}>Volver a documentos</Button>
    {blocker.state === "blocked" && <div className="grid justify-items-start gap-2">
      <p role="alert">Confirma el envío antes de salir de Cobros.</p>
      <Button variant="secondary" className="min-h-11" onPress={blocker.reset}>Continuar aquí</Button>
    </div>}
    {view.kind === "new"
      ? <DocumentRegistration onLockedChange={setLocked} onCreated={document => {
          setLocked(false);
          setFilter("all");
          setOffset(0);
          setNotice(`Documento ${document.documentNumber} registrado.`);
          setView({ kind: "list" });
        }} />
      : <PaymentRegistration id={view.id} locked={locked} onLockedChange={setLocked} />}
  </section>;
}

function DocumentCollection({ filter, offset, onFilterChange, onPage, onAddPayment }: {
  filter: ReceivableStatusFilter; offset: number; onFilterChange: (value: ReceivableStatusFilter) => void;
  onPage: (offset: number) => void; onAddPayment: (id: number) => void;
}) {
  const request = useMemo(() => (signal: AbortSignal) => listReceivables({
    status: filter === "all" ? undefined : filter, limit: pageSize, offset, signal,
  }), [filter, offset]);
  const { read, retry } = useJobRead(request, explainError);
  const page = read.state === "ready" ? read.result : undefined;
  const feedback = read.state === "loading"
    ? <CollectionFeedback state="loading" message="Cargando documentos de cobro…" />
    : read.state === "error"
      ? <CollectionFeedback state="error" message={read.message} onRetry={retry} />
      : offset > 0 && !page?.items.length
        ? <p role="status">No hay documentos en esta página. Vuelve a la página anterior.</p>
        : undefined;

  return <>
    <ReceivableList documents={page?.items.map(documentView) ?? []}
      server={{ filter, onFilterChange, total: page?.total ?? 0, feedback }}
      renderHistory={id => <DocumentHistory id={Number(id)} />}
      onAddPayment={id => onAddPayment(Number(id))} />
    <PageControls label="Páginas de documentos de cobro" offset={offset} total={page?.total} onPage={onPage} />
  </>;
}
