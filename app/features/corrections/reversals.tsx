import { AlertDialog, Button } from "@heroui/react";
import { useContext, useMemo, useRef, useState } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { RecordTable } from "../../components/record-table";
import type { RecordTableColumns } from "../../components/record-table.types";
import { AppError } from "../../lib/http/errors";
import { SessionReadContext } from "../auth/session-boundary";
import { useJobRead } from "../jobs/use-job-read";
import { useSheetWrite } from "../sheets/use-sheet-write";
import { CorrectionFailure, isCorrectionOutcomeUnknown } from "./correction-api";
import { useCorrectionNavigationGuard } from "./correction-navigation";
import {
  getReversalMovement, listReversalMovements, listReversalRequests, prepareReversalDecision, prepareReversalRequest,
  reversalPageSize, type ReversalDecision, type ReversalMovement, type ReversalRequest, type ReversalRole,
} from "./reversal-api";

const movementLabels: Record<ReversalMovement["type"], string> = {
  ingreso_compra: "Ingreso por compra", egreso_obra: "Salida a obra", devolucion_obra: "Devolución desde obra",
  merma: "Merma", ajuste_conteo: "Ajuste de conteo", reversa: "Reversa",
};
const statusLabels = { pending: "Pendiente", authorized: "Autorizada", rejected: "Rechazada" };
const dates = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" });
const formatDate = (value: string) => dates.format(new Date(value));
const readError = (error: unknown) => ({ message: error instanceof AppError ? error.message : "No se pudo cargar la información de reversas." });
const unknownOutcome = "No pudimos confirmar el envío. Reintenta la misma solicitud para consultar su resultado sin duplicarla.";
const reasonError = "Ingresa un motivo de 1 a 1000 caracteres, en una sola línea.";

type Selection = { id: number; request?: ReversalRequest };
type Confirmation = { action: ReversalDecision; movementId: number; requestId: number; reason: string };
type Props = { role: ReversalRole; actorId: number };
type Line = Omit<ReversalMovement["lines"][number], "id"> & { id: string };
const columns: RecordTableColumns<Line> = [
  { id: "itemId", label: "Artículo", render: row => `#${row.itemId}` },
  { id: "quantity", label: "Cantidad", render: row => `${row.quantity} ${row.unit}` },
  { id: "stock", label: "Cambio de stock", render: row => row.stockDelta },
  { id: "delivered", label: "Cambio en obra", render: row => row.deliveredDelta },
];
const unitCost: RecordTableColumns<Line> = [{ id: "cost", label: "Costo unitario", render: row => `${row.unitCost} CLP` }];

function inverted(delta: string) {
  if (delta === "0.000" || delta === "-0.000") return "0.000";
  return delta.startsWith("-") ? `+${delta.slice(1)}` : `-${delta}`;
}

function MovementLines({ movement, role, preview = false }: { movement: ReversalMovement; role: ReversalRole; preview?: boolean }) {
  const rows = movement.lines.map(line => ({ ...line, id: String(line.id), ...(preview && {
    stockDelta: inverted(line.stockDelta), deliveredDelta: inverted(line.deliveredDelta),
  }) }));
  return <div className="@container grid min-w-0 gap-1 [&_[role=columnheader]]:break-normal [&_[role=columnheader]]:wrap-normal [&_[role=columnheader]]:hyphens-none">
    <p className="text-xs text-muted @min-[32rem]:hidden">Desplaza la tabla horizontalmente para ver todas las columnas.</p>
    <RecordTable label={preview ? "Cambios al autorizar la reversa" : "Líneas del movimiento"}
      columns={role === "management" && !preview ? [...columns, ...unitCost] : columns} rows={rows} />
  </div>;
}

function RequestSummary({ request, onViewMovement }: { request: ReversalRequest; onViewMovement?: (id: number) => void }) {
  const resultId = request.reversalMovementId;
  return <div className="grid min-w-0 gap-1 wrap-anywhere text-sm">
    {resultId !== null && <div className="flex flex-wrap items-center gap-2">
      <p>Movimiento resultante MOV-{resultId}</p>
      {onViewMovement && <Button variant="secondary" className="min-h-11" onPress={() => onViewMovement(resultId)}>Ver MOV-{resultId}</Button>}
    </div>}
    <p>Solicitud #{request.id} · {statusLabels[request.status]} · {formatDate(request.requestedAt)}</p>
    <p>Solicitada por cuenta #{request.requestedBy}</p>
    <p>Motivo de la solicitud: {request.reason}</p>
    {request.decisionReason && <p>Motivo de la decisión: {request.decisionReason}</p>}
    {request.decidedAt && <p>Decisión registrada por cuenta #{request.decidedBy} el {formatDate(request.decidedAt)}.</p>}
  </div>;
}

export function Reversals({ role, actorId }: Props) {
  return <ReversalWorkspace key={`${role}:${actorId}`} role={role} actorId={actorId} />;
}

function ReversalWorkspace({ role, actorId }: Props) {
  const warehouse = role === "warehouse";
  const [history, setHistory] = useState(false);
  const [historyMovementId, setHistoryMovementId] = useState<number>();
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Selection>();
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<string>();
  const [decision, setDecision] = useState<Confirmation>();
  const [receipt, setReceipt] = useState<ReversalRequest>();
  const [uncertain, setUncertain] = useState(false);
  const attempt = useRef<ReturnType<typeof prepareReversalRequest> | null>(null);
  const access = useContext(SessionReadContext);
  const write = useSheetWrite();
  const unconfirmed = write.busy || uncertain;
  const locked = write.disabled || uncertain || Boolean(decision);
  const blocker = useCorrectionNavigationGuard(unconfirmed && !write.suspended);

  const loadList = useMemo(() => async (signal: AbortSignal) => warehouse && !history
    ? { kind: "movements" as const, page: await listReversalMovements(offset, role, signal) }
    : { kind: "requests" as const, page: await listReversalRequests(offset, signal, history ? undefined : "pending", historyMovementId) },
  [warehouse, history, offset, role, historyMovementId]);
  const loadSelected = useMemo(() => selected && (async (signal: AbortSignal) => {
    const [movement, requests] = await Promise.all([
      getReversalMovement(selected.id, role, signal),
      warehouse && !selected.request ? listReversalRequests(0, signal, undefined, selected.id) : undefined,
    ]);
    return { movement, existing: requests?.items.find(request => request.status !== "rejected") };
  }), [selected, role, warehouse]);
  const list = useJobRead(loadList, readError);
  const detail = useJobRead(loadSelected, readError);
  const movement = detail.read.state === "ready" ? detail.read.result.movement : undefined;
  const existing = detail.read.state === "ready" ? detail.read.result.existing : undefined;
  const original = selected?.request;
  const currentRequest = !history && !warehouse && original && list.read.state === "ready" && list.read.result.kind === "requests"
    ? list.read.result.page.items.find(row => row.id === original.id && row.movementId === original.movementId &&
      row.requestedBy === original.requestedBy && row.requestedAt === original.requestedAt && row.reason === original.reason && row.status === "pending")
    : undefined;
  const canAct = movement && movement.type !== "reversa" && !receipt && !history && !list.pending && !detail.pending && (warehouse
    ? !original && !existing
    : currentRequest?.movementId === movement.id);
  const canConfirm = decision && canAct && !write.disabled && currentRequest?.id === decision.requestId && movement?.id === decision.movementId;

  function select(selection: Selection | undefined) {
    setSelected(selection);
    setReason("");
    setError(undefined);
    setFieldError(undefined);
    setReceipt(undefined);
  }

  function changeView(showHistory: boolean, movementId?: number) {
    select(undefined);
    setOffset(0);
    setHistory(showHistory);
    setHistoryMovementId(movementId);
  }

  function prepare(choice?: ReversalDecision) {
    if (!canAct || locked || attempt.current || !movement) return;
    const trimmed = reason.trim();
    if (!trimmed || trimmed.length > 1000 || /\p{Cc}/u.test(reason)) {
      setFieldError(reasonError);
      return;
    }
    if (choice) {
      if (currentRequest) setDecision({ action: choice, movementId: movement.id, requestId: currentRequest.id, reason: trimmed });
    } else if (warehouse) send(prepareReversalRequest(movement.id, trimmed, actorId));
  }

  function send(prepared = attempt.current) {
    const session = access?.runtime.snapshot();
    if (!prepared || write.disabled || (session && (session.state !== "active" || session.suspended))) return;
    if (attempt.current && attempt.current !== prepared) return;
    attempt.current = prepared;
    setDecision(undefined);
    setError(undefined);
    void write.run(prepared.send, result => {
      attempt.current = null;
      setUncertain(false);
      setReceipt(result);
      setReason("");
      list.retry();
      detail.retry();
    }, failure => {
      if (isCorrectionOutcomeUnknown(failure, uncertain)) {
        setUncertain(true);
        setError(unknownOutcome);
        return;
      }
      attempt.current = null;
      setUncertain(false);
      if (failure instanceof CorrectionFailure && failure.fields.reason) setFieldError(failure.fields.reason);
      if (failure instanceof AppError && ["ALREADY_DECIDED", "REVERSAL_PENDING", "IDEMPOTENCY_KEY_REUSED"].includes(failure.code)) {
        changeView(true, selected?.id);
      }
      setError(failure instanceof AppError ? failure.message : "No se pudo completar la operación.");
    }, () => { setUncertain(true); setError(unknownOutcome); });
  }

  return <section aria-label="Reversas de inventario" className="mt-5 grid min-w-0 gap-4">
    <div className="flex flex-wrap gap-2">
      <Button aria-pressed={!history} isDisabled={locked} variant="secondary" className="min-h-11" onPress={() => changeView(false)}>
        {warehouse ? "Movimientos" : "Solicitudes pendientes"}
      </Button>
      <Button aria-pressed={history} isDisabled={locked} variant="secondary" className="min-h-11" onPress={() => changeView(true)}>Historial de reversas</Button>
    </div>
    {historyMovementId && <p>Historial de MOV-{historyMovementId}</p>}
    {list.read.state === "loading" && <CollectionFeedback state="loading" message="Cargando registros…" />}
    {list.read.state === "error" && <CollectionFeedback state="error" message={list.read.message} onRetry={list.retry} />}
    {list.read.state === "ready" && <>
      {list.read.result.page.items.length === 0 && <CollectionFeedback state="empty" title="Sin registros"
        message="No hay registros en esta página." />}
      <ul className="grid gap-2">
        {list.read.result.kind === "movements" ? list.read.result.page.items.map(row => <li key={row.id} className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" className="min-h-11" aria-pressed={selected?.id === row.id} isDisabled={locked} onPress={() => select({ id: row.id })}>Ver {row.folio}</Button>
          <span>{movementLabels[row.type]} · {formatDate(row.occurredAt)}</span>
        </li>) : list.read.result.page.items.map(row => <li key={row.id} className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" className="min-h-11" aria-pressed={selected?.request?.id === row.id} isDisabled={locked}
            onPress={() => select({ id: row.movementId, request: row })}>Revisar solicitud #{row.id}</Button>
          <span>MOV-{row.movementId} · {statusLabels[row.status]} · {formatDate(row.requestedAt)}</span>
        </li>)}
      </ul>
      {(offset > 0 || list.read.result.page.total > reversalPageSize) && <nav aria-label="Páginas de reversas" className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" className="min-h-11" isDisabled={locked || offset === 0} onPress={() => { select(undefined); setOffset(offset - reversalPageSize); }}>Anterior</Button>
        <span>Página {offset / reversalPageSize + 1}</span>
        <Button variant="secondary" className="min-h-11" isDisabled={locked || offset + reversalPageSize >= list.read.result.page.total}
          onPress={() => { select(undefined); setOffset(offset + reversalPageSize); }}>Siguiente</Button>
      </nav>}
    </>}
    {error && <CollectionFeedback state="error" message={error} />}
    {selected && detail.read.state === "loading" && <CollectionFeedback state="loading" message="Cargando movimiento…" />}
    {selected && detail.read.state === "error" && <CollectionFeedback state="error" message={detail.read.message} onRetry={detail.retry} />}
    {movement && <section aria-label={`Detalle ${movement.folio}`} className="grid min-w-0 gap-3 rounded-xl border border-separator p-4">
      <h2 className="text-lg font-semibold">{movement.folio} · {movementLabels[movement.type]}</h2>
      <p>Bodega #{movement.warehouseId}{movement.jobId ? ` · Obra #${movement.jobId}` : ""}</p>
      <MovementLines movement={movement} role={role} />
      {(selected?.request ?? existing) && !receipt && <RequestSummary request={(selected?.request ?? existing)!} />}
      {canAct && <div className="grid max-w-xl gap-2">
        <LabeledField label="Motivo" name="reason" value={reason} isRequired validationBehavior="aria" error={fieldError}
          isReadOnly={locked} onChange={value => { setReason(value); setFieldError(undefined); }} />
        {warehouse ? <Button className="min-h-11 justify-self-start" isDisabled={locked} onPress={() => prepare()}>Solicitar reversa</Button>
          : <div className="flex flex-wrap gap-2">
            <Button variant="danger" className="min-h-11" isDisabled={locked} onPress={() => prepare("authorize")}>Autorizar reversa</Button>
            <Button variant="secondary" className="min-h-11" isDisabled={locked} onPress={() => prepare("reject")}>Rechazar solicitud</Button>
          </div>}
      </div>}
    </section>}
    {write.busy && <CollectionFeedback state="loading" message="Enviando solicitud…" />}
    {uncertain && <Button className="min-h-11 justify-self-start" isDisabled={write.disabled} onPress={() => send()}>Reintentar envío original</Button>}
    {receipt && <section aria-label="Comprobante de reversa" className="grid gap-2 rounded-xl border border-separator p-4">
      <h2 className="font-semibold" role="status">{receipt.status === "pending" ? "Solicitud registrada" : `Reversa ${statusLabels[receipt.status].toLowerCase()}`}</h2>
      <RequestSummary request={receipt} onViewMovement={id => select({ id })} />
      <Button variant="secondary" className="min-h-11 justify-self-start" onPress={() => changeView(true, receipt.movementId)}>Ver historial del movimiento</Button>
    </section>}
    <AlertDialog.Backdrop isOpen={Boolean(decision)} onOpenChange={open => { if (!open) setDecision(undefined); }}>
      <AlertDialog.Container placement="center" className="max-h-full p-4">
        <AlertDialog.Dialog className="min-w-0 max-w-full overflow-y-auto sm:max-w-2xl">
          <AlertDialog.Header><AlertDialog.Heading>{decision?.action === "authorize" ? "Confirmar autorización" : "Confirmar rechazo"}</AlertDialog.Heading></AlertDialog.Header>
          <AlertDialog.Body>
            {decision && <div className="grid min-w-0 gap-2 wrap-anywhere">
              <p>Solicitud #{decision.requestId} · MOV-{decision.movementId}</p>
              {!canConfirm && <p role="status">Vuelve a revisar la solicitud y su movimiento antes de confirmar.</p>}
              {decision.action === "authorize" ? <>
                <p>Se creará una reversa de todas las líneas. Los saldos de bodega y obra cambiarán según estas cantidades. El movimiento original se conserva.</p>
                {movement && <MovementLines movement={movement} role={role} preview />}
              </> : <p>Se cerrará la solicitud como rechazada. El stock y lo entregado a obra se mantendrán.</p>}
              <p>Motivo de la decisión: {decision.reason}</p>
            </div>}
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button variant="secondary" className="min-h-11" onPress={() => setDecision(undefined)}>Cancelar</Button>
            <Button variant="danger" className="min-h-11" isDisabled={!canConfirm} onPress={() => {
              if (canConfirm && currentRequest) send(prepareReversalDecision(currentRequest, decision.action, decision.reason, actorId));
            }}>{decision?.action === "authorize" ? "Confirmar autorización" : "Confirmar rechazo"}</Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
    <AlertDialog.Backdrop isOpen={blocker.state === "blocked"} onOpenChange={open => { if (!open) blocker.reset?.(); }}>
      <AlertDialog.Container placement="center">
        <AlertDialog.Dialog>
          <AlertDialog.Header><AlertDialog.Heading>Hay un envío por confirmar</AlertDialog.Heading></AlertDialog.Header>
          <AlertDialog.Body>Si sales, el envío puede completarse. Consulta el historial antes de iniciar otro.</AlertDialog.Body>
          <AlertDialog.Footer>
            <Button variant="secondary" className="min-h-11" onPress={() => blocker.reset?.()}>Seguir aquí</Button>
            <Button variant="danger" className="min-h-11" onPress={() => blocker.proceed?.()}>Salir del flujo</Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  </section>;
}
