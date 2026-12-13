import { ActionAlert, useNotify } from "../../components/action-feedback";
import { Button, Link } from "@heroui/react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { useJobRead } from "../jobs/use-job-read";
import type { JobReadRole } from "../jobs/job";
import { createFilesApi } from "./file-api";
import { FileUpload, fileLabels } from "./file-upload";
import { fileMessage, useFileAction } from "./use-file-action";

const api = createFilesApi();
const describe = (error: unknown) => ({ message: fileMessage(error) });
const dates = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" });

export function JobFiles({ jobId, userId, role, closed }: { jobId: number; userId: number; role: JobReadRole; closed: boolean }) {
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const request = useMemo(() => async (signal: AbortSignal) => ({ ...await api.listFiles(jobId, offset, signal), jobId, offset }), [jobId, offset]);
  const { read, retry } = useJobRead(request, describe);
  const page = read.state === "ready" && read.result.jobId === jobId && read.result.offset === offset ? read.result : undefined;
  const notify = useNotify();
  const action = useFileAction();
  const feedback = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (error) feedback.current?.focus(); }, [error]);
  const heading = useRef<HTMLHeadingElement>(null);
  function refresh() { setOffset(0); retry(); }
  function remove(id: number) {
    setMessage(""); setError(undefined);
    void action.run(signal => api.deleteFile(id, signal), () => {
      notify("success", "Archivo eliminado");
      setMessage("Archivo eliminado de la obra."); heading.current?.focus(); refresh();
    }, error => { setError(fileMessage(error)); notify("danger", "No se pudo confirmar la eliminación"); });
  }
  return <section aria-labelledby="job-files-heading" className="grid min-w-0 gap-4 border-t border-separator pt-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 ref={heading} tabIndex={-1} id="job-files-heading" className="text-lg font-semibold">Fotos y archivos</h2>
      <Button variant="secondary" className="min-h-11" isDisabled={action.disabled} onPress={refresh}>Actualizar archivos</Button>
    </div>
    <p className="text-sm text-muted">Evidencias de esta obra. Subir archivos no envía ni aprueba una hoja de servicio.</p>
    {role === "technician" && !closed && <FileUpload jobId={jobId} onStored={refresh} />}
    {closed && <p>La obra está finalizada: puedes consultar sus archivos, pero no agregar nuevos.</p>}
    {error && <div ref={feedback} tabIndex={-1}><CollectionFeedback state="error" message={error} onRetry={() => { setError(undefined); refresh(); }} /></div>}
    {action.busy && <p role="status">Eliminando archivo…</p>}
    {message && <ActionAlert status="success">{message}</ActionAlert>}
    {read.state === "error" ? <CollectionFeedback state="error" message={read.message} onRetry={retry} />
      : !page ? <CollectionFeedback state="loading" message={read.state === "loading" && read.slow ? "Omega está tardando en responder…" : "Cargando archivos…"} />
      : <>
        {page.items.length === 0 ? <CollectionFeedback state="empty" title="Sin archivos en esta página"
          message="Todavía no hay evidencias disponibles aquí. Actualiza para consultar la primera página." />
          : <ul aria-label="Archivos almacenados" className="grid min-w-0 gap-3 sm:grid-cols-2">
            {page.items.map(file => <li key={file.id} className="grid min-w-0 content-start gap-3 rounded-xl border border-separator bg-surface p-4">
              <h3 className="font-semibold">{fileLabels[file.slot]} · Archivo {file.id}</h3>
              <p className="text-sm text-muted">{file.kind === "document" ? "PDF" : file.contentType.replace("image/", "").toUpperCase()} · {(file.byteSize / 1024).toLocaleString("es-CL", { maximumFractionDigits: 0 })} KiB</p>
              <time className="text-sm" dateTime={file.createdAt}>{dates.format(new Date(file.createdAt))}</time>
              <p className="text-sm">{file.immutableAt ? "Evidencia de hoja aprobada · protegida" : file.sheetId ? "Asociado a una hoja de servicio" : "Almacenado en la obra"}</p>
              <Link aria-label={`${file.kind === "document" ? "Descargar PDF" : "Abrir imagen"} ${file.id} en otra pestaña`} href={`/api/files/${file.id}/content`} target="_blank" rel="noopener noreferrer" className="min-h-11 w-fit py-3">
                {file.kind === "document" ? "Descargar PDF" : "Abrir imagen"} {file.id}<span className="sr-only"> en otra pestaña</span>
              </Link>
              {role === "technician" && file.uploadedBy === userId && !file.immutableAt && !action.disabled &&
                <ConfirmAction trigger={`Eliminar archivo ${file.id}`} title={`¿Eliminar archivo ${file.id}?`}
                  description="Dejará de estar disponible en la obra. Conserva una copia si la necesitas; esta acción no tiene opción de deshacer."
                  confirmLabel="Eliminar archivo" onConfirm={() => remove(file.id)} />}
            </li>)}
          </ul>}
        <nav aria-label="Páginas de archivos" className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" className="min-h-11" isDisabled={offset === 0 || action.disabled} onPress={() => setOffset(n => Math.max(0, n - 20))}>Anterior</Button>
          <p className="text-sm">Página {offset / 20 + 1} · {page.total} archivos</p>
          <Button variant="secondary" className="min-h-11" isDisabled={offset + 20 >= page.total || offset > 2147483627 || action.disabled} onPress={() => setOffset(n => n + 20)}>Siguiente</Button>
        </nav>
      </>}
  </section>;
}
