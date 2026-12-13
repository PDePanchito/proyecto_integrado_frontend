import { ActionAlert, useNotify } from "../../components/action-feedback";
import { Button, Link } from "@heroui/react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { AppError } from "../../lib/http/errors";
import { createFilesApi } from "../files/file-api";
import type { StoredFile } from "../files/file";
import { useJobRead } from "../jobs/use-job-read";
import { createSheetsApi, sheetFeedback } from "./sheet-api";
import { evidencePatch, type SheetEvidence } from "./sheet-evidence";
import type { ServiceSheet, SheetScope } from "./sheet";
import { SheetCheckboxRow } from "./sheet-checkbox-row";
import { SheetGuard } from "./sheet-guard";
import { SignaturePad } from "./signature-pad";
import { useSheetWrite } from "./use-sheet-write";

const files = createFilesApi(), sheets = createSheetsApi();
const describe = (error: unknown) => error instanceof AppError && [403, 404].includes(error.status ?? 0)
  ? { message: error.message, recovery: "terminal" as const } : sheetFeedback(error);
const stage = { before: "Antes", during: "Durante", after: "Después", signature: "Firma", document: "Documento" };
function selectable(file: StoredFile, current: ServiceSheet) {
  try { evidencePatch(current, { photos: [file], signature: null }); return true; } catch { return false; }
}
function EvidenceLink({ file }: { file: StoredFile }) {
  return <Link href={`/api/files/${file.id}/content`} target="_blank" rel="noopener noreferrer" className="min-h-11 py-3">
    Ver {file.kind === "signature" ? "firma" : "foto"} {file.id}<span className="sr-only"> en otra pestaña</span>
  </Link>;
}
function PhotoPicker({ current, selection, onChange, locked, onDenied }: {
  current: ServiceSheet; selection: SheetEvidence; onChange: (value: SheetEvidence) => void; locked: boolean; onDenied: (message: string) => void;
}) {
  const [offset, setOffset] = useState(0);
  const request = useCallback(async (signal: AbortSignal) => ({ ...await files.listFiles(current.jobId, offset, signal), offset }), [current.jobId, offset]);
  const { read, retry } = useJobRead(request, describe);
  useLayoutEffect(() => { if (read.state === "error" && read.recovery === "terminal") onDenied(read.message); }, [read, onDenied]);
  const page = read.state === "ready" && read.result.offset === offset ? read.result : undefined;
  const candidates = page ? page.items.filter(file => selectable(file, current)) : [];
  return <section aria-label="Seleccionar fotos almacenadas" className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Fotos disponibles de la obra</h3>
      <Button className="min-h-11" variant="secondary" isDisabled={locked} onPress={retry}>Actualizar fotos</Button></div>
    <p className="text-sm text-muted">Solo fotos propias disponibles para esta hoja. Los PDF y las firmas no cuentan como fotos. Puedes agregar fotos desde la ficha de la obra.</p>
    {read.state === "loading" || (read.state === "ready" && !page) ? <CollectionFeedback state="loading" message={read.state === "loading" && read.slow ? "Omega está tardando en responder…" : "Cargando fotos…"} />
      : read.state === "error" ? <CollectionFeedback state="error" message={read.message} onRetry={retry} /> : <>
        {!candidates.length && <p>No hay fotos compatibles en esta página. Revisa otra página o agrega fotos en la obra.</p>}
        <ul className="grid min-w-0 gap-2 sm:grid-cols-2">{candidates.map(file => <li key={file.id} className="grid min-w-0 content-start gap-1">
          <SheetCheckboxRow label={`Foto ${file.id} · ${stage[file.slot]}`} disabled={locked}
            selected={selection.photos.some(photo => photo.id === file.id)} onChange={checked => {
            if (!locked) onChange({ ...selection, photos: checked ? [...selection.photos.filter(photo => photo.id !== file.id), file] : selection.photos.filter(photo => photo.id !== file.id) });
          }} />
          <div className="px-3"><EvidenceLink file={file} /></div>
        </li>)}</ul>
        <nav aria-label="Páginas de fotos" className="flex flex-wrap items-center gap-3">
          <Button className="min-h-11" variant="secondary" isDisabled={locked || offset === 0} onPress={() => setOffset(n => n - 20)}>Fotos anteriores</Button>
          <span>Página {offset / 20 + 1}</span>
          <Button className="min-h-11" variant="secondary" isDisabled={locked || offset + 20 >= read.result.total || offset > 2147483627} onPress={() => setOffset(n => n + 20)}>Más fotos</Button>
        </nav>
      </>}
  </section>;
}
export function SheetEvidenceEditor({ current: initial, scope, editable, disabled, stale, onSaved, onDenied, onReload, onBack }: {
  current: ServiceSheet; scope: SheetScope; editable: boolean; disabled: boolean; stale: boolean;
  onSaved: (sheet: ServiceSheet) => void; onDenied: (message: string) => void; onReload: () => void; onBack: () => void;
}) {
  const [current, setCurrent] = useState(initial), [selection, setSelection] = useState<SheetEvidence>();
  const [feedback, setFeedback] = useState<ReturnType<typeof sheetFeedback>>(), [notice, setNotice] = useState("");
  const [upload, setUpload] = useState<ReturnType<typeof files.prepareUpload>>();
  const [drawing, setDrawing] = useState(false), [padKey, setPadKey] = useState(0), [abandoned, setAbandoned] = useState(false);
  const notify = useNotify();
  const action = useSheetWrite(); const { cancel } = action; const heading = useRef<HTMLHeadingElement>(null), status = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  useLayoutEffect(() => { if (feedback || notice) status.current?.focus(); }, [feedback, notice]);
  const request = useCallback((signal: AbortSignal) => sheets.savedEvidence(scope, current, signal), [scope, current]);
  const { read, retry } = useJobRead(request, describe);
  useLayoutEffect(() => {
    if (editable && read.state === "ready" && read.result.revision === current.version) setSelection(previous => {
      if (!previous) return read.result;
      // Revalidate saved files while retaining unsaved choices and a newly stored signature.
      const photos = previous.photos.flatMap(file => current.currentVersion.photoFileIds.includes(file.id)
        ? read.result.photos.filter(saved => saved.id === file.id) : [file]);
      const signature = previous.signature?.id === current.currentVersion.signatureFileId ? read.result.signature : previous.signature;
      return { photos, signature };
    });
    if (read.state === "error" && read.recovery === "terminal") onDenied(read.message);
  }, [read, onDenied, editable, current.version, current.currentVersion]);
  useLayoutEffect(() => {
    if (!editable) { cancel(); setUpload(undefined); setDrawing(false); setPadKey(n => n + 1); setSelection(undefined); }
  }, [editable, cancel]);
  const mustReload = stale || (editable && feedback?.recovery === "reload") || (read.state === "error" && read.recovery === "reload");
  const evidence = editable ? selection : read.state === "ready" ? read.result : undefined;
  const registeredPhotos = current.currentVersion.photoFileIds.length;
  const reloadMessage = editable ? "La hoja cambió. Recarga y revisa antes de guardar evidencias." : "La hoja cambió. Recarga para volver a consultar las evidencias.";
  const locked = disabled || action.disabled || !selection || read.state !== "ready" || read.result.revision !== current.version || mustReload;
  const dirty = Boolean(selection && (JSON.stringify(selection.photos.map(file => file.id).sort((a, b) => a - b)) !== JSON.stringify(current.currentVersion.photoFileIds) ||
    (selection.signature?.id ?? null) !== current.currentVersion.signatureFileId));
  const guarded = dirty || drawing || Boolean(upload) || action.busy || mustReload;
  function leave() { action.cancel(); setAbandoned(true); }
  function failure(error: unknown, write: boolean) {
    notify("danger", write ? "No se pudo guardar la selección" : "No se pudo preparar la firma");
    if (error instanceof AppError && [401, 403, 404].includes(error.status ?? 0)) { onDenied(error.message); return; }
    setFeedback(sheetFeedback(error, write));
  }
  function save() {
    if (locked || !editable || upload || drawing || !selection) return;
    setFeedback(undefined); setNotice("");
    try {
      void action.run(signal => sheets.updateEvidence(scope, current, selection, signal), result => {
        if (dirty) notify("success", "Evidencias guardadas en la hoja");
        setCurrent(result); onSaved(result); setSelection(undefined); setNotice("Selección de evidencias guardada. La hoja sigue como borrador.");
      }, error => failure(error, true), () => setFeedback(sheetFeedback(undefined, true)));
    } catch (error) { failure(error, true); }
  }
  function sendSignature(operation: ReturnType<typeof files.prepareUpload>) {
    setFeedback(undefined); setNotice("");
    void action.run(operation.send, file => {
      setSelection(previous => previous ? { ...previous, signature: file } : previous);
      setUpload(undefined); setDrawing(false); setPadKey(n => n + 1);
      notify("success", "Firma subida. Guarda la selección para vincularla");
      setNotice("Firma almacenada. Guarda la selección para asociarla a esta hoja.");
    }, error => {
      notify("danger", "No se pudo confirmar la subida de la firma");
      if (error instanceof AppError && [401, 403, 404].includes(error.status ?? 0)) onDenied(error.message);
      else if (error instanceof AppError && error.code === "JOB_CLOSED") setFeedback({ message: error.message, recovery: "reload" });
      else setFeedback({ message: error instanceof AppError ? error.message : "No pudimos confirmar la firma. Reintenta la misma subida.", recovery: "input" });
    }, () => setFeedback({ message: "La subida se interrumpió. Reintenta la misma firma para evitar duplicados.", recovery: "input" }));
  }
  if (abandoned) return null;
  return <section aria-label="Fotos y firma de la hoja" className="grid min-w-0 gap-5">
    <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">Fotos y firma · Hoja {current.id}</h2>
    <p>Versión {current.currentVersion.number} · {editable ? "Borrador" : "Solo lectura"}</p>
    {editable && <p className="text-sm">Para enviar se requieren al menos tres fotos almacenadas y una firma. Puedes guardar una selección incompleta como borrador.</p>}
    {read.state === "loading" && <CollectionFeedback state="loading" message="Comprobando las evidencias guardadas…" />}
    {read.state === "error" && !stale && <CollectionFeedback state="error" message={!editable && read.recovery === "reload" ? reloadMessage : read.message}
      onRetry={read.recovery === "retry" ? retry : undefined} />}
    {read.state === "ready" && (read.result.missingPhotoIds.length > 0 || read.result.missingSignature) && <ActionAlert status="danger">
      Algunas evidencias guardadas ya no están disponibles.{read.result.missingPhotoIds.length > 0 && ` Fotos faltantes: ${read.result.missingPhotoIds.join(", ")}.`}
      {read.result.missingSignature && " Falta la firma guardada."}{editable && " Revisa y guarda la selección disponible; puedes agregar nuevas evidencias."}
    </ActionAlert>}
    {evidence && <>
      <div role="status" className="flex flex-wrap gap-2">
        <span className="rounded-lg bg-accent/10 px-3 py-2 text-sm font-semibold">
          {evidence.photos.length} {editable
            ? evidence.photos.length === 1 ? "foto seleccionada" : "fotos seleccionadas"
            : evidence.photos.length === 1 ? "foto disponible" : "fotos disponibles"}
        </span>
        <span className="rounded-lg border border-separator px-3 py-2 text-sm">
          {registeredPhotos} {registeredPhotos === 1 ? "foto guardada" : "fotos guardadas"} en la hoja
        </span>
      </div>
      <ul aria-label={editable ? "Fotos seleccionadas" : "Fotos disponibles"} className="grid gap-2">{evidence.photos.map(file => <li key={file.id} className="flex flex-wrap items-center gap-3">
        <EvidenceLink file={file} />{editable && <Button className="min-h-11" variant="tertiary" isDisabled={locked || Boolean(upload)} onPress={() => { setSelection({ ...evidence, photos: evidence.photos.filter(photo => photo.id !== file.id) }); setNotice(""); }}>Quitar foto {file.id}</Button>}
      </li>)}</ul>
      {editable && <PhotoPicker current={current} selection={evidence} onChange={value => { setSelection(value); setNotice(""); }} locked={locked || Boolean(upload)} onDenied={onDenied} />}
      <section className="grid min-w-0 gap-3 rounded-xl border border-separator p-4" aria-label="Firma del cliente">
        <h3 className="font-semibold">Firma del cliente</h3>
        {evidence.signature ? <><EvidenceLink file={evidence.signature} />
          <p>{evidence.signature.id === current.currentVersion.signatureFileId ? "Firma guardada en la hoja." : "Firma almacenada, pendiente de guardar en la hoja."}</p>
          {editable && <Button className="min-h-11 w-fit" variant="secondary" isDisabled={locked} onPress={() => { setSelection({ ...evidence, signature: null }); setNotice(""); }}>Quitar firma de la selección</Button>}
        </> : editable ? <SignaturePad key={padKey} disabled={locked || Boolean(upload)} onDirty={setDrawing} onPrepare={file => {
          if (locked || upload) return;
          try { const operation = files.prepareUpload({ file, slot: "signature", jobId: scope.jobId }); setUpload(operation); sendSignature(operation); }
          catch (error) { failure(error, false); }
        }} /> : <p>{current.currentVersion.signatureFileId ? "Firma guardada no disponible." : "Sin firma guardada."}</p>}
        {editable && upload && !action.busy && <Button className="min-h-11 w-fit" isDisabled={locked} onPress={() => sendSignature(upload)}>Reintentar misma firma</Button>}
        {editable && action.busy && upload && <p role="status">Almacenando firma…</p>}
        {editable && upload && !action.busy && !action.suspended && <ConfirmAction trigger="Descartar firma pendiente" title="¿Descartar esta firma pendiente?"
          description="La firma podría estar almacenada en la obra. No se borrará del servidor; reintentar conserva el mismo envío y evita duplicados."
          confirmLabel="Descartar trazo y envío" onConfirm={() => { action.cancel(); setUpload(undefined); setDrawing(false); setPadKey(n => n + 1); setFeedback(undefined); }} />}
      </section>
    </>}
    <div ref={status} tabIndex={-1} className="grid gap-2">
      {(stale || (editable && feedback)) && <CollectionFeedback state="error" message={stale ? reloadMessage : feedback!.message} />}
      {editable && notice && !feedback && !stale && <ActionAlert status="success">{notice}</ActionAlert>}
      {mustReload && !action.suspended && (editable
        ? <ConfirmAction trigger="Recargar y revisar" title="¿Recargar la hoja?" description="Se descartará la selección local. Revisa la hoja guardada antes de repetir una operación."
          confirmLabel="Descartar cambios y recargar" onConfirm={() => { action.cancel(); onReload(); }} />
        : <Button className="min-h-11 w-fit" variant="secondary" onPress={onReload}>Recargar y revisar</Button>)}
    </div>
    {editable && <>
      <Button className="min-h-11 w-fit" isDisabled={locked || Boolean(upload) || drawing} onPress={save}>{action.busy && !upload ? "Guardando evidencias…" : "Guardar selección de evidencias"}</Button>
      <p className="text-sm text-muted">Quitar una selección no elimina archivos ni libera su asociación con una versión anterior. Guardar aquí no envía ni aprueba la hoja.</p>
    </>}
    {editable && guarded ? !action.suspended && <ConfirmAction trigger="Volver al borrador" title="¿Dejar las evidencias?" description={mustReload ? "Se consultará la hoja guardada antes de permitir otra edición. Se descartarán los cambios locales." : "Perderás la selección y el trazo locales. Las subidas confirmadas permanecen en la obra."}
      confirmLabel="Volver sin conservar selección" onConfirm={() => { action.cancel(); if (mustReload) onReload(); else onBack(); }} />
      : <Button className="min-h-11 w-fit" variant="secondary" onPress={!editable && mustReload ? onReload : onBack}>{editable ? "Volver al borrador" : "Volver a la hoja"}</Button>}
    <SheetGuard dirty={editable && guarded} onLeave={leave} />
  </section>;
}
