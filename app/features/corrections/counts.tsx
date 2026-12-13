import { AlertDialog, Button } from "@heroui/react";
import { useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { AppError } from "../../lib/http/errors";
import { SessionReadContext } from "../auth/session-boundary";
import { itemError } from "../items/item-api";
import type { WarehouseBalance } from "../items/item";
import { WarehouseSelector } from "../items/warehouse-selector";
import { useJobRead } from "../jobs/use-job-read";
import { formatQuantity } from "../purchase-orders/purchase-order-decimal";
import { useSheetWrite } from "../sheets/use-sheet-write";
import {
  countPageSize, countQuantity, prepareCount, prepareCountDecision, readCountBalance, readCountItemLabel, readCounts,
  type Count, type CountAction, type CountStatus,
} from "./count-api";
import { CorrectionFailure, isCorrectionOutcomeUnknown } from "./correction-api";
import { useCorrectionNavigationGuard } from "./correction-navigation";

const statusLabels: Record<CountStatus, string> = {
  pending: "Pendiente", closed: "Cerrado sin diferencia", authorized: "Autorizado", rejected: "Rechazado",
};
const unknownOutcome = "No pudimos confirmar el resultado. Reintenta el envío original para comprobarlo sin duplicarlo.";
const formatDate = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" });
const formatTime = (value: string) => formatDate.format(new Date(value));
const readError = (error: unknown) => ({ message: error instanceof AppError ? error.message : "No pudimos cargar los conteos." });
type CountOperation = ReturnType<typeof prepareCount>;
type Feedback = { message: string; fields?: Record<string, string>; code?: string };

function useCountSubmission(onFailure: (error: unknown) => string | undefined) {
  const action = useSheetWrite();
  const access = useContext(SessionReadContext);
  const attempt = useRef<CountOperation | null>(null);
  const [feedback, setFeedback] = useState<Feedback>();
  const [uncertain, setUncertain] = useState(false);
  const [saved, setSaved] = useState<Count>();
  const blocker = useCorrectionNavigationGuard((action.busy || uncertain) && !action.suspended);

  function send(prepare?: () => CountOperation) {
    const session = access?.runtime.snapshot();
    if (action.disabled || saved || (session && (session.state !== "active" || session.suspended))) return;
    const operation = attempt.current ?? prepare?.();
    if (!operation) return;
    attempt.current = operation;
    setFeedback(undefined);
    void action.run(operation.send, count => {
      setUncertain(false);
      setSaved(count);
    }, error => {
      const ambiguous = isCorrectionOutcomeUnknown(error, uncertain);
      setUncertain(ambiguous);
      if (ambiguous) setFeedback({ message: unknownOutcome });
      else {
        attempt.current = null;
        setFeedback({
          message: onFailure(error) ?? (error instanceof AppError ? error.message : "No pudimos completar el conteo."),
          fields: error instanceof CorrectionFailure ? error.fields : undefined,
          code: error instanceof AppError ? error.code : undefined,
        });
      }
    }, () => { setUncertain(true); setFeedback({ message: unknownOutcome }); });
  }

  function reset() {
    attempt.current = null;
    setFeedback(undefined);
    setUncertain(false);
    setSaved(undefined);
  }

  return {
    send, reset, feedback, setFeedback, uncertain, saved, blocker, busy: action.busy,
    suspended: action.suspended, locked: action.disabled || uncertain,
    abandon: () => { action.cancel(); blocker.proceed?.(); },
  };
}

type Submission = ReturnType<typeof useCountSubmission>;

function CountSubmissionFeedback({ submission }: { submission: Submission }) {
  const { feedback, busy, uncertain, suspended, blocker, abandon } = submission;
  return <>
    {feedback && <p role="alert" className="rounded-xl border border-danger p-3">{feedback.message}</p>}
    {busy && <p role="status">Enviando conteo…</p>}
    {uncertain && !busy && <Button type="button" isDisabled={suspended} className="min-h-11 justify-self-start"
      onPress={() => submission.send()}>Reintentar envío original</Button>}
    <AlertDialog.Backdrop isOpen={!suspended && blocker.state === "blocked"} onOpenChange={open => {
      if (!open) blocker.reset?.();
    }}>
      <AlertDialog.Container placement="center">
        <AlertDialog.Dialog>
          <AlertDialog.Header><AlertDialog.Heading>¿Salir del conteo?</AlertDialog.Heading></AlertDialog.Header>
          <AlertDialog.Body>El envío podría haberse guardado. Si sales, revisa el historial antes de registrar o decidir otro conteo.</AlertDialog.Body>
          <AlertDialog.Footer>
            <Button type="button" onPress={() => blocker.reset?.()}>Seguir aquí</Button>
            <Button type="button" variant="danger" onPress={abandon}>Salir</Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  </>;
}

function CountFacts({ count }: { count: Count }) {
  return <dl className="grid gap-2 @min-[32rem]:grid-cols-3">
    <div><dt className="font-medium">Saldo al registrar</dt><dd>{formatQuantity(count.expectedQuantity)} {count.unit}</dd></div>
    <div><dt className="font-medium">Cantidad contada</dt><dd>{formatQuantity(count.countedQuantity)} {count.unit}</dd></div>
    <div><dt className="font-medium">Diferencia</dt><dd>{formatQuantity(count.difference)} {count.unit}</dd></div>
  </dl>;
}

function CountAudit({ count }: { count: Count }) {
  return <div className="grid gap-1 text-sm text-muted">
    <p>Registrado por cuenta #{count.recordedBy} el <time dateTime={count.recordedAt}>{formatTime(count.recordedAt)}</time></p>
    {count.decidedAt && <p>Decisión registrada por cuenta #{count.decidedBy} el <time dateTime={count.decidedAt}>{formatTime(count.decidedAt)}</time></p>}
  </div>;
}

function CountReceipt({ count, item, onDone, done }: { count: Count; item?: string; onDone: () => void; done: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section aria-label="Comprobante de conteo" className="grid gap-3 rounded-xl border border-separator p-4">
    <div role="status">
      <h3 ref={heading} tabIndex={-1} className="font-semibold">Conteo #{count.id} · {statusLabels[count.status]}</h3>
      <p>{count.adjustmentMovementId === null ? "El conteo no modificó las existencias."
        : `Ajuste de existencias registrado en MOV-${count.adjustmentMovementId}.`}</p>
    </div>
    <p className="break-words">Bodega #{count.warehouseId} · {item ?? `Artículo #${count.itemId}`}</p>
    <CountFacts count={count} />
    <CountAudit count={count} />
    {count.decisionReason && <p className="break-words">Motivo de la decisión: {count.decisionReason}</p>}
    <Button type="button" variant="secondary" className="min-h-11 justify-self-start" onPress={onDone}>{done}</Button>
  </section>;
}

function CountRegistration({ actorId }: { actorId: number }) {
  const [warehouseId, setWarehouseId] = useState<number>();
  const [code, setCode] = useState("");
  const [balance, setBalance] = useState<WarehouseBalance>();
  const [quantity, setQuantity] = useState("");
  const [lookupFeedback, setLookupFeedback] = useState("");
  const lookup = useSheetWrite();
  const submission = useCountSubmission(error => {
    if (error instanceof CorrectionFailure && error.code === "VERSION_CONFLICT") {
      setBalance(undefined);
      return "El saldo cambió. Consulta las existencias vigentes y vuelve a verificar la cantidad física antes de registrar.";
    }
    return undefined;
  });
  const locked = submission.locked || lookup.disabled;

  function changeLookup(warehouse: number | undefined, itemCode: string) {
    setWarehouseId(warehouse);
    setCode(itemCode);
    if (warehouse !== warehouseId || itemCode.trim().toUpperCase() !== code.trim().toUpperCase()) {
      setBalance(undefined);
      setQuantity("");
    }
    setLookupFeedback("");
    submission.setFeedback(undefined);
  }

  function consult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || warehouseId === undefined) return;
    const itemCode = code.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(itemCode)) {
      setLookupFeedback("Ingresa el código exacto del artículo con letras, números, guion o guion bajo.");
      return;
    }
    setBalance(undefined);
    setLookupFeedback("");
    submission.setFeedback(undefined);
    void lookup.run(signal => readCountBalance(warehouseId, itemCode, signal), setBalance,
      error => setLookupFeedback(itemError(error)), () => setLookupFeedback("La consulta se interrumpió. Vuelve a consultar el saldo."));
  }

  function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!balance || locked) return;
    const counted = countQuantity(quantity, balance.unit);
    if (counted === undefined) {
      submission.setFeedback({ message: "Revisa la cantidad física.", fields: { countedQuantity: balance.unit === "UN"
        ? "Ingresa una cantidad entera igual o mayor que cero." : "Ingresa una cantidad igual o mayor que cero con hasta tres decimales." } });
      return;
    }
    submission.send(() => prepareCount(balance, counted, actorId));
  }

  if (submission.saved) return <CountReceipt count={submission.saved} item={balance && `${balance.itemCode} · ${balance.name}`}
    done="Registrar otro conteo" onDone={() => {
    submission.reset(); setBalance(undefined); setQuantity("");
  }} />;

  return <section aria-label="Conteos de Bodega" className="grid min-w-0 gap-4">
    <form aria-label="Consultar saldo para conteo" noValidate onSubmit={consult} className="grid gap-3">
      <fieldset disabled={locked} className="grid gap-3">
        <legend className="mb-2 font-semibold">Consultar saldo para conteo</legend>
        <WarehouseSelector selectedId={warehouseId} onChange={id => {
          if (id !== warehouseId) changeLookup(id, code);
        }} />
        <LabeledField label="Código del artículo" value={code} onChange={value => changeLookup(warehouseId, value)}
          isRequired isDisabled={locked} autoComplete="off" validationBehavior="aria" error={lookupFeedback || undefined}
          hint="Usa el código del catálogo, por ejemplo ART-001." />
        <Button type="submit" variant="secondary" className="min-h-11 justify-self-start" isDisabled={locked || warehouseId === undefined}>
          {lookup.busy ? "Consultando saldo…" : "Consultar saldo"}
        </Button>
      </fieldset>
    </form>
    {balance && <form aria-label="Registrar conteo físico" noValidate onSubmit={register} className="grid gap-3 rounded-xl border border-separator p-4">
      <div role="status">
        <h3 className="break-words font-semibold">{balance.itemCode} · {balance.name}</h3>
        <p>Saldo consultado: {formatQuantity(balance.quantity)} {balance.unit}</p>
      </div>
      <LabeledField label={`Cantidad física (${balance.unit})`} name="countedQuantity" value={quantity}
        onChange={value => { setQuantity(value); submission.setFeedback(undefined); }} isRequired
        isDisabled={locked} validationBehavior="aria" inputMode="decimal" error={submission.feedback?.fields?.countedQuantity} />
      <Button type="submit" className="min-h-11 justify-self-start" isDisabled={locked}>Registrar conteo</Button>
    </form>}
    <CountSubmissionFeedback submission={submission} />
  </section>;
}

function CountConfirmation({ countId, action, reason, impact, onConfirm }: {
  countId: number; action: CountAction; reason: string; impact: string; onConfirm: () => void;
}) {
  const descriptionId = useId();
  const authorize = action === "authorize";
  return <AlertDialog>
    <Button variant="secondary" className="min-h-11">{authorize ? "Autorizar conteo" : "Rechazar conteo"}</Button>
    <AlertDialog.Backdrop className="max-h-full">
      <AlertDialog.Container placement="center" className="max-h-full p-4">
        <AlertDialog.Dialog aria-describedby={descriptionId} className="min-w-0 max-w-full overflow-y-auto">
          {({ close }) => <>
            <AlertDialog.Header><AlertDialog.Heading>{authorize ? "¿Autorizar" : "¿Rechazar"} el conteo #{countId}?</AlertDialog.Heading></AlertDialog.Header>
            <AlertDialog.Body id={descriptionId}>
              <div className="grid min-w-0 gap-2 wrap-anywhere">
                <p>{impact}</p>
                <p>Motivo de la decisión: {reason}</p>
              </div>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button type="button" variant="secondary" className="min-h-11" onPress={close}>Cancelar</Button>
              <Button type="button" className="min-h-11" onPress={() => { close(); onConfirm(); }}>
                {authorize ? "Confirmar autorización" : "Confirmar rechazo"}
              </Button>
            </AlertDialog.Footer>
          </>}
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  </AlertDialog>;
}

function CountDecision({ count, actorId, stale, onStale, onClose }: {
  count: Count; actorId: number; stale: boolean; onStale: () => void; onClose: (refresh: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const labelRequest = useMemo(() => (signal: AbortSignal) =>
    readCountItemLabel(count.warehouseId, count.itemId, signal), [count.warehouseId, count.itemId]);
  const { read: label } = useJobRead(labelRequest, readError);
  const submission = useCountSubmission(error => {
    if (error instanceof CorrectionFailure && error.code === "VERSION_CONFLICT") {
      onStale();
      return "El saldo cambió desde ese conteo. Sigue pendiente. Recházalo para que Bodega pueda registrar un nuevo conteo.";
    }
    if (error instanceof CorrectionFailure && error.fields.itemId) {
      return "El ajuste requiere un precio vigente positivo para el artículo. El conteo sigue pendiente.";
    }
    return undefined;
  });
  const resolved = submission.feedback?.code === "ALREADY_DECIDED";
  const unavailable = submission.feedback?.code === "NOT_FOUND";
  const canDecide = count.status === "pending" && !resolved && !unavailable;
  const cleaned = reason.trim();
  const validReason = cleaned.length > 0 && cleaned.length <= 1000 && !/\p{Cc}/u.test(reason);
  const warehouse = `Bodega #${count.warehouseId}`;
  const item = (label.state === "ready" && label.result) || `Artículo #${count.itemId}`;
  if (submission.saved) return <CountReceipt count={submission.saved} item={item} done="Volver a los conteos" onDone={() => onClose(true)} />;

  function decide(action: CountAction) {
    if (!canDecide || (action === "authorize" && stale) || !validReason || submission.locked) return;
    submission.send(() => prepareCountDecision(count, action, cleaned, actorId));
  }

  return <section aria-label={`Conteo #${count.id}`} className="grid min-w-0 gap-4 rounded-xl border border-separator p-4">
    <h3 className="font-semibold">Conteo #{count.id} · {statusLabels[count.status]}</h3>
    <p className="break-words">{warehouse} · {item}</p>
    <CountFacts count={count} />
    <CountAudit count={count} />
    {count.decisionReason && <p className="break-words">Motivo de la decisión: {count.decisionReason}</p>}
    {count.adjustmentMovementId !== null && <p>Ajuste: MOV-{count.adjustmentMovementId}</p>}
    {canDecide && <>
      {stale && !submission.feedback && <p role="status">Este conteo quedó desactualizado. Recházalo para permitir un nuevo conteo de Bodega.</p>}
      <LabeledField label="Motivo de la decisión" value={reason} onChange={value => {
        setReason(value); submission.setFeedback(undefined);
      }} maxLength={1000} isRequired isDisabled={submission.locked} validationBehavior="aria" hint="Hasta 1000 caracteres."
      error={submission.feedback?.fields?.reason} />
      <div className="flex flex-wrap gap-2">
        {validReason && !submission.locked && !stale
          ? <CountConfirmation countId={count.id} action="authorize" reason={cleaned}
            impact={`${warehouse} · ${item}. Se aplicará una diferencia de ${formatQuantity(count.difference)} ${count.unit} y el saldo quedará en ${formatQuantity(count.countedQuantity)} ${count.unit}.`}
            onConfirm={() => decide("authorize")} />
          : <Button type="button" variant="secondary" className="min-h-11" isDisabled>Autorizar conteo</Button>}
        {validReason && !submission.locked
          ? <CountConfirmation countId={count.id} action="reject" reason={cleaned}
            impact="El saldo vigente se conserva. Bodega podrá registrar un nuevo conteo."
            onConfirm={() => decide("reject")} />
          : <Button type="button" variant="secondary" className="min-h-11" isDisabled>Rechazar conteo</Button>}
      </div>
    </>}
    <CountSubmissionFeedback submission={submission} />
    <Button type="button" variant="ghost" className="min-h-11 justify-self-start" isDisabled={submission.locked}
      onPress={() => onClose(resolved || unavailable)}>Volver a los conteos</Button>
  </section>;
}

function CountHistory({ actorId }: { actorId: number }) {
  const filterId = useId();
  const [status, setStatus] = useState<CountStatus | "all">("pending");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Count>();
  const [stale, setStale] = useState<ReadonlySet<number>>(new Set());
  const query = useMemo(() => (signal: AbortSignal) => readCounts(status, offset, signal), [status, offset]);
  const { read, retry } = useJobRead(query, readError);
  const page = read.state === "ready" ? read.result : undefined;
  if (selected) return <CountDecision key={selected.id} count={selected} actorId={actorId}
    stale={stale.has(selected.id)} onStale={() => setStale(previous => new Set(previous).add(selected.id))}
    onClose={refresh => { setSelected(undefined); if (refresh) retry(); }} />;

  return <section aria-label="Historial de conteos" className="grid min-w-0 gap-4">
    <div className="grid max-w-sm gap-1">
      <label htmlFor={filterId} className="text-sm font-medium">Estado del conteo</label>
      <select id={filterId} value={status} onChange={event => {
        setStatus(event.currentTarget.value as typeof status); setOffset(0);
      }} className="min-h-11 rounded-lg border border-(--field-border) bg-surface px-3 py-2">
        <option value="pending">Pendientes</option>
        <option value="all">Todos los conteos</option>
        <option value="authorized">Autorizados</option>
        <option value="rejected">Rechazados</option>
        <option value="closed">Cerrados sin diferencia</option>
      </select>
    </div>
    {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando conteos…" />}
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={retry} />}
    {page && <>
      {!page.items.length && <CollectionFeedback state="empty" title="Sin conteos en esta página" message="Cambia el filtro o vuelve a la página anterior." />}
      <ul className="grid gap-3" aria-label="Conteos">
        {page.items.map(count => <li key={count.id} className="grid min-w-0 gap-2 rounded-xl border border-separator p-3">
            <p className="font-semibold">Conteo #{count.id} · {statusLabels[count.status]}</p>
            <p>Bodega #{count.warehouseId} · Artículo #{count.itemId}</p>
            <CountFacts count={count} />
            <CountAudit count={count} />
            <Button type="button" variant="secondary" className="min-h-11 justify-self-start"
              onPress={() => setSelected(count)}>{count.status === "pending" ? "Revisar" : "Ver"} conteo #{count.id}</Button>
          </li>)}
      </ul>
      <nav aria-label="Páginas de conteos" className="flex flex-wrap items-center gap-2">
        <span>Página {offset / countPageSize + 1} · {page.total} conteos</span>
        <Button type="button" variant="ghost" className="min-h-11" isDisabled={offset === 0}
          onPress={() => setOffset(offset - countPageSize)}>Anterior</Button>
        <Button type="button" variant="ghost" className="min-h-11" isDisabled={offset + countPageSize >= page.total}
          onPress={() => setOffset(offset + countPageSize)}>Siguiente</Button>
      </nav>
    </>}
  </section>;
}

export function Counts({ role, actorId }: { role: "warehouse" | "management"; actorId: number }) {
  if (role !== "management" && role !== "warehouse") return null;
  return <section aria-label="Conteos físicos" className="mt-6 grid min-w-0 gap-4">
    <h2 className="text-xl font-semibold">Conteos físicos</h2>
    {role === "warehouse" ? <CountRegistration actorId={actorId} /> : <CountHistory actorId={actorId} />}
  </section>;
}
