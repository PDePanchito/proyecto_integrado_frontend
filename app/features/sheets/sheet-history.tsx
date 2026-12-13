import { ActionAlert, useNotify } from "../../components/action-feedback";
import { Button, Label, ListBox, Select } from "@heroui/react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { useJobRead } from "../jobs/use-job-read";
import { createSheetsApi, sheetFeedback, SheetFailure } from "./sheet-api";
import type { ServiceSheet, SheetScope } from "./sheet";
import type { SheetCatalog } from "./sheet-options";
import { SheetGuard } from "./sheet-guard";
import { SheetVersionView } from "./sheet-version-view";
import { useSheetWrite } from "./use-sheet-write";

const api = createSheetsApi();
function HistoricalVersion({ current, scope, id, catalog, onDenied }: {
  current: ServiceSheet; scope: SheetScope; id: number; catalog?: SheetCatalog; onDenied: (message: string) => void;
}) {
  const request = useCallback((signal: AbortSignal) => api.history(scope, current, id, signal), [scope, current, id]);
  const { read, retry } = useJobRead(request, sheetFeedback);
  useLayoutEffect(() => { if (read.state === "error" && read.recovery === "terminal") onDenied(read.message); }, [read, onDenied]);
  return read.state === "loading" ? <CollectionFeedback state="loading" message="Cargando versión…" />
    : read.state === "error" ? <CollectionFeedback state="error" message={read.message} onRetry={read.recovery === "retry" ? retry : undefined} />
    : <SheetVersionView value={read.result} catalog={catalog} />;
}
export function SheetHistory({ current, scope, catalog, closed, disabled, stale, onDenied, onReload, onBack }: {
  current: ServiceSheet; scope: SheetScope; catalog?: SheetCatalog; closed: boolean; disabled: boolean; stale: boolean;
  onDenied: (message: string) => void; onReload: () => void; onBack: () => void;
}) {
  const [selected, setSelected] = useState(current.currentVersionId);
  const [operation, setOperation] = useState<ReturnType<typeof api.prepareCorrection>>();
  const [feedback, setFeedback] = useState<ReturnType<typeof sheetFeedback>>();
  const [receipt, setReceipt] = useState<ServiceSheet>();
  const [abandoned, setAbandoned] = useState(false);
  const notify = useNotify();
  const action = useSheetWrite(), heading = useRef<HTMLHeadingElement>(null), status = useRef<HTMLDivElement>(null);
  const reload = stale || feedback?.recovery === "reload", guarded = Boolean(operation) || action.busy || reload;
  const allowed = scope.role === "technician" && current.currentVersion.status === "approved";
  const locked = action.disabled || disabled || closed || reload || !allowed;
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => { if (feedback || receipt) status.current?.focus(); }, [feedback, receipt]);
  function correct() {
    if (action.disabled || receipt || (!operation && locked)) return;
    const attempt = operation ?? api.prepareCorrection(scope, current); setOperation(attempt); setFeedback(undefined);
    void action.run(attempt.send, result => { setOperation(undefined); setReceipt(result); notify("success", "Nuevo borrador de corrección creado"); }, error => {
      notify("danger", "No se pudo confirmar la corrección");
      const failure = sheetFeedback(error);
      if (failure.recovery === "terminal") { onDenied(failure.message); return; }
      if (error instanceof SheetFailure && error.recovery !== "retry") { setOperation(undefined); setFeedback(failure); }
      else setFeedback({ recovery: "retry", message: "No pudimos confirmar la corrección. Reintenta la misma creación o consulta la hoja antes de crear otra." });
    }, () => setFeedback({ recovery: "retry", message: "La creación se interrumpió. Reintenta la misma corrección o consulta la hoja guardada." }));
  }
  function readback() { action.cancel(); onReload(); }
  if (abandoned) return null;
  return <section aria-label="Historial y correcciones" className="grid min-w-0 gap-5">
    <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">Historial de la hoja {current.id}</h2>
    <p className="break-words">{current.author.displayName} · {current.versionIds.length} versiones · Actual: versión {current.currentVersion.number}</p>
    {!action.suspended && <Select fullWidth value={String(selected)} isDisabled={guarded || Boolean(receipt)} onChange={key => { const id = Number(key); if (current.versionIds.includes(id)) setSelected(id); }}>
      <Label>Versión a consultar</Label><Select.Trigger className="min-h-11"><Select.Value /><Select.Indicator /></Select.Trigger>
      <Select.Popover><ListBox>{current.versionIds.map((id, index) => <ListBox.Item key={id} id={String(id)} textValue={`Versión ${index + 1}${id === current.currentVersionId ? " · Actual" : " · Histórica"}`}>
        Versión {index + 1}{id === current.currentVersionId ? " · Actual" : " · Histórica"}<ListBox.ItemIndicator /></ListBox.Item>)}</ListBox></Select.Popover>
    </Select>}
    {selected === current.currentVersionId ? <SheetVersionView value={current.currentVersion} catalog={catalog} />
      : <HistoricalVersion key={selected} current={current} scope={scope} id={selected} catalog={catalog} onDenied={onDenied} />}
    <div ref={status} tabIndex={-1} className="grid gap-3">
      {receipt && <ActionAlert status="success">Corrección creada: versión {receipt.currentVersion.number}. La original sigue protegida. Consulta el borrador actual para continuar y agregar fotos y firma nuevas.</ActionAlert>}
      {feedback && <ActionAlert status="danger">{feedback.message}</ActionAlert>}
      {stale && <ActionAlert status="danger">La hoja cambió. Consulta la versión actual antes de continuar.</ActionAlert>}
      {action.busy && <p role="status">Creando corrección…</p>}
    </div>
    {!receipt && allowed && selected === current.currentVersionId && <>
      <p>La corrección conserva el trabajo, las horas, el checklist y los materiales. Necesita fotos y firma nuevas. La versión anterior permanece intacta.</p>
      <p>Mientras la corrección esté en borrador, esta hoja queda pendiente y no aporta horas aprobadas al cálculo de la obra. No cambia el stock ni cierra la obra.</p>
      {closed && <p>La obra está finalizada. Solo puedes consultar sus versiones.</p>}
      {!operation && (locked ? <Button className="min-h-11 w-fit" isDisabled>Crear corrección</Button> : <ConfirmAction trigger="Crear corrección" title="¿Crear una nueva versión?"
        description="La versión aprobada se conservará. Se abrirá un borrador con el trabajo guardado, sin fotos ni firma. La hoja quedará pendiente hasta aprobar la nueva versión."
        confirmLabel="Crear borrador de corrección" onConfirm={correct} />)}
    </>}
    {operation && !action.busy && <Button className="min-h-11 w-fit" isDisabled={action.suspended} onPress={correct}>Reintentar misma corrección</Button>}
    {receipt ? <Button className="min-h-11 w-fit" isDisabled={action.suspended} onPress={readback}>Consultar borrador actual</Button>
      : guarded ? !action.suspended && <ConfirmAction trigger="Volver a la hoja" title="¿Consultar la hoja guardada?"
        description="La corrección podría haberse creado. Se consultará el estado del servidor antes de permitir otra operación."
        confirmLabel="Consultar hoja actual" onConfirm={readback} />
        : <Button className="min-h-11 w-fit" variant="secondary" onPress={onBack}>Volver a la hoja</Button>}
    <SheetGuard dirty={guarded} onLeave={() => { action.cancel(); setAbandoned(true); }} />
  </section>;
}
