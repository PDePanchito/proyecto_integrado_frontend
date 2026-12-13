import { ActionAlert, useNotify } from "../../components/action-feedback";
import { AppError } from "../../lib/http/errors";
import { AlertDialog, Button, Label, Radio, RadioGroup } from "@heroui/react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { FileTrigger } from "react-aria-components";
import { useBlocker } from "react-router";
import { ConfirmAction } from "../../components/confirm-action";
import { CollectionFeedback } from "../../components/collection-feedback";
import { createFilesApi } from "./file-api";
import { maxFileBytes, type FileSlot } from "./file";
import { fileMessage, useFileAction } from "./use-file-action";

const api = createFilesApi();
export const fileLabels: Record<FileSlot, string> = { before: "Antes", during: "Durante", after: "Después", signature: "Firma", document: "Documento" };
type UploadSlot = Exclude<FileSlot, "signature">;
type Selection = { file: File; preview?: string; operation: ReturnType<typeof api.prepareUpload> };

export function FileUpload({ jobId, onStored }: { jobId: number; onStored: () => void }) {
  const [slot, setSlot] = useState<UploadSlot>("before");
  const [selected, setSelected] = useState<Selection>();
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState<string>();
  const [previewFailed, setPreviewFailed] = useState(false);
  const notify = useNotify();
  const [notice, setNotice] = useState("");
  const action = useFileAction();
  const leaveDescription = useId();
  const picker = useRef<HTMLButtonElement>(null);
  const restorePickerFocus = useRef(false);
  useLayoutEffect(() => {
    if (restorePickerFocus.current && !action.disabled && !attempted) {
      restorePickerFocus.current = false; picker.current?.focus();
    }
  }, [action.disabled, attempted, selected]);
  const feedback = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (error) feedback.current?.focus(); }, [error]);
  const blocker = useBlocker(Boolean(selected));
  useEffect(() => {
    if (!selected) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (selected.preview) URL.revokeObjectURL(selected.preview);
    };
  }, [selected]);
  function choose(files: FileList | null) {
    // Native mobile file/camera pickers suspend and resume the tab right as onChange fires.
    if (action.busy || attempted || !files?.length) return;
    setNotice("");
    const file = files[0];
    const allowed = slot === "document" ? ["application/pdf"] : ["image/jpeg", "image/png", "image/webp"];
    if (files.length !== 1 || !file.size || file.size > maxFileBytes || !allowed.includes(file.type)) {
      setSelected(undefined);
      setError(`Selecciona un ${slot === "document" ? "PDF" : "JPEG, PNG o WebP"} con contenido y de hasta 8 MiB.`);
      return;
    }
    try {
      const operation = api.prepareUpload({ file, slot, jobId });
      const preview = slot === "document" ? undefined : URL.createObjectURL(file);
      setPreviewFailed(false); setSelected({ file, operation, preview }); setError(undefined);
    } catch (error) { setError(fileMessage(error)); }
  }
  function clear(focus = true) {
    restorePickerFocus.current = focus;
    setSelected(undefined); setAttempted(false); setError(undefined);
  }
  function send() {
    if (!selected || action.disabled) return;
    setAttempted(true); setError(undefined); setNotice("");
    void action.run(selected.operation.send, () => {
      notify("success", slot === "document" ? "Documento subido a la obra" : "Foto subida a la obra");
      setNotice("Archivo almacenado correctamente en la obra."); clear(); onStored();
    }, error => {
      const rejected = error instanceof AppError && (error.code === "UNSUPPORTED_MEDIA_TYPE" || error.code === "PAYLOAD_TOO_LARGE");
      if (rejected) clear(false);
      setError(fileMessage(error));
      notify("danger", rejected ? "Archivo rechazado. Selecciona otro" : "No se pudo confirmar la subida");
    });
  }
  return <section aria-label="Subir evidencia" className="grid min-w-0 gap-4 rounded-2xl border border-separator bg-surface p-4">
    <h3 className="font-semibold">Agregar foto o documento</h3>
    <p className="text-sm text-muted">Fotos JPEG, PNG o WebP y documentos PDF, hasta 8 MiB. Se requiere conexión.</p>
    <RadioGroup value={slot} onChange={value => { clear(false); setNotice(""); setSlot(value as UploadSlot); }} isDisabled={action.disabled || attempted}>
      <Label>Etapa o tipo de archivo</Label>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {(["before", "during", "after", "document"] as const).map(value => <Radio key={value} value={value} className="min-h-11">
          <Radio.Content className="min-h-11"><Radio.Control className="border-2 border-(--field-border)"><Radio.Indicator /></Radio.Control><Label>{fileLabels[value]}</Label></Radio.Content>
        </Radio>)}
      </div>
    </RadioGroup>
    <FileTrigger acceptedFileTypes={slot === "document" ? ["application/pdf"] : ["image/jpeg", "image/png", "image/webp"]} onSelect={choose}>
      <Button ref={picker} variant="secondary" className="min-h-11 w-fit max-w-full whitespace-normal" isDisabled={action.disabled || attempted}>
        {slot === "document" ? "Seleccionar PDF" : "Seleccionar foto"}
      </Button>
    </FileTrigger>
    {selected && <div className="grid min-w-0 gap-3">
      <p className="break-all text-sm">{selected.file.name} · {(selected.file.size / 1024 / 1024).toLocaleString("es-CL", { maximumFractionDigits: 2 })} MiB</p>
      {selected.preview && !previewFailed && <img onError={() => setPreviewFailed(true)} src={selected.preview} alt="Vista previa local de la foto seleccionada" className="max-h-56 w-full rounded-xl bg-default object-contain" />}
      {previewFailed && <p>Vista previa no disponible. El servidor verificará el formato al subir el archivo.</p>}
      <p className="text-sm">{attempted ? "Si el envío se interrumpe, reintenta esta misma subida para evitar duplicados." : "La selección todavía no está guardada."}</p>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11 max-w-full whitespace-normal" isDisabled={action.disabled} onPress={send}>
          {action.busy ? "Subiendo…" : attempted ? "Reintentar misma subida" : "Subir archivo"}
        </Button>
        {!attempted && <Button variant="tertiary" className="min-h-11" onPress={() => clear()}>Quitar selección</Button>}
      </div>
      {attempted && !action.disabled && <ConfirmAction trigger="Descartar este envío" title="¿Descartar el envío pendiente?"
        description="El archivo podría haberse almacenado. Actualizaremos la lista: revísala antes de seleccionar otra vez el mismo archivo. No se eliminará ningún archivo del servidor."
        confirmLabel="Descartar y consultar archivos" onConfirm={() => { clear(); onStored(); }} />}
    </div>}
    {error && <div ref={feedback} tabIndex={-1}><CollectionFeedback state="error" message={error} /></div>}
    {action.busy && <p role="status" className="text-sm">Subiendo el archivo. Espera la confirmación de almacenamiento.</p>}
    {notice && <ActionAlert status="success">{notice}</ActionAlert>}
    <AlertDialog.Backdrop isKeyboardDismissDisabled={false} isOpen={!action.suspended && blocker.state === "blocked"} onOpenChange={open => { if (!open && blocker.state === "blocked") blocker.reset(); }}>
      <AlertDialog.Container placement="center">
        <AlertDialog.Dialog aria-describedby={leaveDescription}>
          <AlertDialog.Header><AlertDialog.Heading>¿Salir de los archivos?</AlertDialog.Heading></AlertDialog.Header>
          <AlertDialog.Body id={leaveDescription}>{attempted ? "La subida podría haberse guardado. Al volver, consulta los archivos antes de subir otra vez." : "Perderás la selección sin subir. El archivo original seguirá en tu dispositivo."}</AlertDialog.Body>
          <AlertDialog.Footer>
            <Button variant="secondary" className="min-h-11" onPress={() => { if (blocker.state === "blocked") blocker.reset(); }}>Seguir aquí</Button>
            <Button variant="danger" className="min-h-11" onPress={() => { if (blocker.state === "blocked") { action.cancel(); clear(false); blocker.proceed(); } }}>Salir</Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  </section>;
}
