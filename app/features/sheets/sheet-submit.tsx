import { ActionAlert, useNotify } from "../../components/action-feedback";
import { Button, Link } from "@heroui/react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { ConfirmAction } from "../../components/confirm-action";
import { AppError } from "../../lib/http/errors";
import { createSheetsApi, sheetFeedback, SheetFailure } from "./sheet-api";
import type { ServiceSheet, SheetScope } from "./sheet";
import { sheetHours, sheetMaterial } from "./sheet-display";
import type { SheetOptions } from "./sheet-options";
import { SheetGuard } from "./sheet-guard";
import { submissionIssues } from "./sheet-submission";
import { useSheetWrite } from "./use-sheet-write";

const api = createSheetsApi();
const date = new Intl.DateTimeFormat("es-CL", { dateStyle: "long", timeStyle: "short", timeZone: "America/Santiago" });
export function SheetSubmit({ current, scope, catalog, closed, disabled, stale, onApproved, onDenied, onReload, onBack, onOpenEvidence }: {
  current: ServiceSheet; scope: SheetScope; catalog?: SheetOptions; closed: boolean; disabled: boolean; stale: boolean;
  onApproved: (value: ServiceSheet) => void; onDenied: (message: string) => void; onReload: () => void; onBack: () => void; onOpenEvidence: () => void;
}) {
  const [operation, setOperation] = useState<ReturnType<typeof api.prepareSubmit>>();
  const [feedback, setFeedback] = useState<ReturnType<typeof sheetFeedback>>();
  const [abandoned, setAbandoned] = useState(false);
  const action = useSheetWrite(), heading = useRef<HTMLHeadingElement>(null), status = useRef<HTMLDivElement>(null);
  const notify = useNotify();
  const requirementsId = useId();
  const version = current.currentVersion, approved = version.status === "approved";
  const issues = submissionIssues(current, catalog);
  const reload = stale || feedback?.recovery === "reload";
  const locked = action.disabled || disabled || closed || reload || scope.role !== "technician";
  const guarded = Boolean(operation) || action.busy || reload;
  const reasons = [...new Set([
    ...(operation ? [] : issues),
    ...(closed ? ["La obra está finalizada. No se puede iniciar un envío nuevo."] : []),
    ...(stale && feedback?.recovery !== "reload" ? ["La hoja cambió. Consulta la versión guardada antes de continuar."] : []),
    ...(feedback ? [feedback.message] : []),
  ])];
  const warningTitle = feedback ? (operation ? "Envío sin confirmar" : "No se pudo enviar la hoja")
    : closed || stale ? "Envío bloqueado" : "Requisitos pendientes";
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => { if (feedback || approved) status.current?.focus(); }, [feedback, approved]);
  function submit() {
    if (action.disabled || (!operation && (locked || approved || issues.length))) return;
    const attempt = operation ?? api.prepareSubmit(scope, current); setOperation(attempt); setFeedback(undefined);
    void action.run(attempt.send, value => { setOperation(undefined); notify("success", "Hoja enviada y aprobada"); onApproved(value); }, error => {
      notify("danger", "No se pudo confirmar el envío");
      if (error instanceof AppError && [401, 403, 404].includes(error.status ?? 0)) { onDenied(error.message); return; }
      if (error instanceof SheetFailure && error.recovery !== "retry") { setOperation(undefined); setFeedback(sheetFeedback(error)); }
      else setFeedback({ recovery: "retry", message: error instanceof SheetFailure ? error.message : "No pudimos confirmar el envío. Reintenta el mismo envío o consulta la hoja guardada antes de modificarla." });
    }, () => setFeedback({ recovery: "retry", message: "El envío se interrumpió. Reintenta el mismo envío para evitar duplicados o consulta la hoja guardada." }));
  }
  function leave() { action.cancel(); setAbandoned(true); }
  if (abandoned) return null;
  return <section aria-label="Revisar y enviar hoja" className="grid min-w-0 gap-5">
    <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">{approved ? "Hoja aprobada automáticamente" : "Revisar antes de enviar"}</h2>
    <p>Hoja {current.id} · Versión {version.number} · {current.author.displayName}</p>
    <dl className="grid min-w-0 gap-3 rounded-xl border border-separator p-4">
      <div><dt className="font-semibold">Trabajo realizado</dt><dd className="whitespace-pre-wrap break-words">{version.description ?? "Sin descripción"}</dd></div>
      <div><dt className="font-semibold">Horas trabajadas</dt><dd>{sheetHours(version.hours)}</dd></div>
      <div><dt className="font-semibold">Tipo de servicio</dt><dd>{catalog?.serviceTypes.find(type => type.id === version.serviceTypeId)?.label ?? version.serviceTypeId ?? "Sin informar"}</dd></div>
      <div><dt className="font-semibold">Checklist guardado</dt><dd><ul>{version.answers.map(answer => <li key={answer.itemId} className="break-words">
        {catalog?.serviceTypes.find(type => type.id === version.serviceTypeId && type.checklistVersion === version.checklistVersion)?.checklist.find(item => item.id === answer.itemId)?.label ?? answer.itemId}: {answer.checked ? "Completado" : "Sin marcar"}
      </li>)}</ul></dd></div>
      <div><dt className="font-semibold">Materiales declarados</dt><dd>{version.materials.length ? <ul>{version.materials.map(line => <li key={line.itemId} className="break-words">{sheetMaterial(line, catalog)}</li>)}</ul> : "Sin materiales declarados"}</dd></div>
      <div><dt className="font-semibold">Evidencias guardadas en la hoja</dt><dd>{version.photoFileIds.length} fotos · {version.signatureFileId ? "Firma guardada" : "Sin firma"}</dd></div>
    </dl>
    <div className="flex flex-wrap gap-3" aria-label="Consultar evidencias antes de enviar">{version.photoFileIds.map(id => <Link key={id} href={`/api/files/${id}/content`} target="_blank" rel="noopener noreferrer" className="min-h-11 py-3">Foto {id}<span className="sr-only"> en otra pestaña</span></Link>)}
      {version.signatureFileId && <Link href={`/api/files/${version.signatureFileId}/content`} target="_blank" rel="noopener noreferrer" className="min-h-11 py-3">Firma del cliente<span className="sr-only"> en otra pestaña</span></Link>}
    </div>
    {!approved && <p className="text-sm text-muted">Al enviar, el servidor comprobará los campos, archivos y la tarifa aplicable. Si cumple los requisitos, aprobará y protegerá esta versión automáticamente. La obra seguirá abierta y no se descontará stock.</p>}
    {(approved || reasons.length > 0 || action.busy) && <div ref={status} tabIndex={-1} className="grid gap-3">
      {approved ? <>
        <ActionAlert status="success">El servidor confirmó la aprobación automática. Esta versión y sus evidencias están protegidas.</ActionAlert>
        <p>Origen: sistema · <time dateTime={version.approvedAt!}>{date.format(new Date(version.approvedAt!))}</time></p>
        <p>La aprobación no cierra la obra ni descuenta stock.</p>
      </> : <>
        {reasons.length > 0 && <ActionAlert id={requirementsId} status={feedback ? "danger" : "warning"} role="alert" title={warningTitle}>
          {reasons.map(reason => <p key={reason}>{reason}</p>)}
        </ActionAlert>}
        {action.busy && <p role="status">Enviando y comprobando la aprobación…</p>}
      </>}
    </div>}
    {!approved && !operation && (locked || issues.length > 0 ? <Button className="min-h-11 w-fit" aria-describedby={reasons.length ? requirementsId : undefined} isDisabled>Enviar hoja</Button>
      : <ConfirmAction trigger="Enviar hoja" title="¿Enviar y proteger esta versión?"
        description="Se enviarán los datos y evidencias guardados. Si la validación es correcta, la aprobación será automática y esta versión no podrá editarse."
        confirmLabel="Enviar y aprobar automáticamente" onConfirm={submit} />)}
    {!approved && !locked && !guarded && (version.photoFileIds.length < 3 || !version.signatureFileId) && <Button className="min-h-11 w-fit" variant="secondary" onPress={onOpenEvidence}>Ir a Fotos y firma</Button>}
    {operation && !action.busy && <Button className="min-h-11 w-fit" isDisabled={action.suspended} onPress={submit}>Reintentar mismo envío</Button>}
    {approved && stale && <ActionAlert status="warning" role="alert">El envío fue confirmado, pero hay una versión más reciente. Consulta la hoja guardada.</ActionAlert>}
    {(operation || reload) && !action.suspended && <ConfirmAction trigger="Consultar hoja guardada" title="¿Consultar el resultado guardado?"
      description="La solicitud puede haberse completado. Se descartará el intento local y se leerá el estado del servidor antes de hacer cambios."
      confirmLabel="Consultar el resultado" onConfirm={() => { action.cancel(); onReload(); }} />}
    {guarded ? !action.suspended && <ConfirmAction trigger="Volver al borrador" title="¿Dejar este envío?" description="El envío podría haberse completado. Consulta la hoja guardada al volver; no lo repitas como una operación nueva."
      confirmLabel="Consultar hoja al volver" onConfirm={() => { action.cancel(); onReload(); }} />
      : <Button className="min-h-11 w-fit" variant="secondary" onPress={onBack}>{approved ? "Ver hoja aprobada" : "Volver al borrador"}</Button>}
    <SheetGuard dirty={guarded} onLeave={leave} />
  </section>;
}
