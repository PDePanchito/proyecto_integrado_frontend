import { Link } from "@heroui/react";
import type { SheetVersion } from "./sheet";
import { sheetHours, sheetMaterial } from "./sheet-display";
import type { SheetOptions } from "./sheet-options";

const date = new Intl.DateTimeFormat("es-CL", { dateStyle: "long", timeStyle: "short", timeZone: "America/Santiago" });
export function SheetVersionView({ value, catalog }: { value: SheetVersion; catalog?: SheetOptions }) {
  const type = catalog?.serviceTypes.find(type => type.id === value.serviceTypeId && type.checklistVersion === value.checklistVersion);
  return <article aria-label={`Detalle de versión ${value.number}`} className="grid min-w-0 gap-4 rounded-xl border border-separator p-4">
    <h3 className="text-lg font-semibold">Versión {value.number} · {value.status === "approved" ? "Aprobada automáticamente" : "Borrador"}</h3>
    <p className="text-sm text-muted">{value.replacesVersionId === null ? "Versión original" : `Corrige la versión ${value.number - 1}`} · Creada el <time dateTime={value.createdAt}>{date.format(new Date(value.createdAt))}</time></p>
    <dl className="grid min-w-0 gap-3">
      <div><dt className="font-semibold">Descripción del trabajo</dt><dd className="whitespace-pre-wrap break-words">{value.description ?? "Sin informar"}</dd></div>
      <div><dt className="font-semibold">Horas trabajadas</dt><dd>{sheetHours(value.hours)}</dd></div>
      <div><dt className="font-semibold">Servicio y checklist</dt><dd className="break-words">{type?.label ?? value.serviceTypeId ?? "Sin informar"}{value.checklistVersion !== null && ` · Checklist ${value.checklistVersion}`}</dd></div>
    </dl>
    {!type && value.serviceTypeId && <p>La definición de este checklist no está disponible. Se muestran los identificadores guardados, sin reinterpretar las respuestas.</p>}
    <ul className="grid gap-2">{value.answers.map(answer => <li key={answer.itemId} className="break-words">{type?.checklist.find(item => item.id === answer.itemId)?.label ?? answer.itemId}: {answer.checked ? "Completado" : "Sin marcar"}</li>)}</ul>
    <section aria-label="Materiales guardados"><h4 className="font-semibold">Materiales declarados</h4>{value.materials.length ? <ul>{value.materials.map(line => <li key={line.itemId} className="break-words">{sheetMaterial(line, catalog)}</li>)}</ul> : <p>Sin materiales declarados</p>}</section>
    <section aria-label="Evidencias de esta versión" className="grid gap-2"><h4 className="font-semibold">Fotos y firma</h4><p>{value.photoFileIds.length} fotos · {value.signatureFileId ? "Firma guardada" : "Sin firma"}</p>
      <div className="flex flex-wrap gap-3">{value.photoFileIds.map((id, index) => <Link key={id} aria-label={`Foto ${index + 1} de versión ${value.number}, en otra pestaña`} className="min-h-11 py-3" href={`/api/files/${id}/content`} target="_blank" rel="noopener noreferrer">Foto {index + 1}</Link>)}
        {value.signatureFileId && <Link aria-label={`Firma del cliente de versión ${value.number}, en otra pestaña`} className="min-h-11 py-3" href={`/api/files/${value.signatureFileId}/content`} target="_blank" rel="noopener noreferrer">Firma del cliente</Link>}</div>
    </section>
    {value.approvedAt && <p>Origen: sistema · Aprobada el <time dateTime={value.approvedAt}>{date.format(new Date(value.approvedAt))}</time>. Esta versión y sus evidencias están protegidas.</p>}
  </article>;
}
