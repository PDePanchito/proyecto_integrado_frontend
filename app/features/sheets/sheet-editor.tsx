import { Button, Description, Label, TextArea, TextField } from "@heroui/react";
import { useLayoutEffect, useRef, useState } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { LabeledField } from "../../components/labeled-field";
import { createSheetsApi, sheetBasics, sheetFeedback } from "./sheet-api";
import { SheetGuard } from "./sheet-guard";
import type { ServiceSheet, SheetScope } from "./sheet";
import { useSheetWrite } from "./use-sheet-write";

const api = createSheetsApi();
export function SheetEditor({ initial, latest, scope, closed, onBack, onReload, onDenied }: {
  initial: ServiceSheet; latest: ServiceSheet; scope: SheetScope; closed: boolean; onBack: () => void; onReload: () => void; onDenied: (message: string) => void;
}) {
  const [current, setCurrent] = useState(initial);
  const [description, setDescription] = useState(initial.currentVersion.description ?? "");
  const [hours, setHours] = useState(initial.currentVersion.hours ?? "");
  const [feedback, setFeedback] = useState<ReturnType<typeof sheetFeedback>>();
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  const action = useSheetWrite(); const status = useRef<HTMLDivElement>(null);
  const dirty = description !== (current.currentVersion.description ?? "") || hours !== (current.currentVersion.hours ?? "");
  const stale = latest.version > current.version;
  const mustReload = stale || feedback?.recovery === "reload";
  const editable = scope.role === "technician" && !closed && current.currentVersion.status === "draft";
  const locked = action.disabled || mustReload || feedback?.recovery === "terminal";
  const guarded = dirty || action.busy || mustReload;
  useLayoutEffect(() => { if (feedback || notice || stale) status.current?.focus(); }, [feedback, notice, stale]);
  function save() {
    if (locked || !editable) return;
    setNotice("");
    try { sheetBasics(description, hours); } catch (error) { setFeedback(sheetFeedback(error, true)); return; }
    setFeedback(undefined); setNotice("");
    void action.run(signal => api.updateBasics(scope, current, description, hours, signal), result => {
      setCurrent(result); setDescription(result.currentVersion.description ?? ""); setHours(result.currentVersion.hours ?? "");
      setNotice(result.version === current.version ? "No hay cambios para guardar." : "Borrador guardado.");
    }, error => {
      const failure = sheetFeedback(error, true);
      if (failure.recovery === "terminal") onDenied(failure.message); else setFeedback(failure);
    }, () => setFeedback(sheetFeedback(undefined, true)));
  }
  return <section aria-label={`Hoja de servicio ${current.id}`} className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-center gap-3"><h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">Hoja {current.id}</h2>
      <span className="rounded-full bg-default px-3 py-1 text-sm">{current.currentVersion.status === "approved" ? "Aprobada automáticamente" : "Borrador"}</span></div>
    <p className="break-words text-sm text-muted">{current.author.displayName} · Versión {current.currentVersion.number}</p>
    {closed && <p role="status">La obra está finalizada. Puedes consultar la hoja, pero no guardar cambios.</p>}
    {editable ? <form aria-label="Editar borrador de servicio" noValidate onSubmit={event => { event.preventDefault(); save(); }} className="grid gap-4">
      <TextField value={description} onChange={value => { setDescription(value); setNotice(""); }} isDisabled={locked} fullWidth>
        <Label>Descripción del trabajo</Label><TextArea rows={5} className="min-h-32 border border-(--field-border)" />
        <Description>Puedes guardar un borrador incompleto.</Description>
      </TextField>
      <LabeledField label="Horas trabajadas" value={hours} onChange={value => { setHours(value); setNotice(""); }} isDisabled={locked} inputMode="decimal"
        hint="Usa punto decimal, hasta tres decimales. Vacío indica que aún no se han informado." />
      <Button type="submit" className="min-h-11 w-fit" isDisabled={locked}>{action.busy ? "Guardando…" : "Guardar borrador"}</Button>
    </form> : <dl className="grid min-w-0 gap-3">
      <div><dt className="font-semibold">Descripción del trabajo</dt><dd className="whitespace-pre-wrap break-words">{current.currentVersion.description ?? "Sin informar"}</dd></div>
      <div><dt className="font-semibold">Horas trabajadas</dt><dd>{current.currentVersion.hours ?? "Sin informar"}</dd></div>
    </dl>}
    <div ref={status} tabIndex={-1} className="grid gap-3">
      {(feedback || stale) && <CollectionFeedback state="error" message={stale ? "La hoja cambió desde que la abriste. Recarga y revisa antes de guardar." : feedback!.message} />}
      {notice && <p role="status">{notice}</p>}
      {mustReload && !action.suspended && <ConfirmAction trigger="Recargar y revisar" title="¿Recargar la hoja?"
        description="Se descartarán los cambios locales y se leerá la hoja guardada. Revísala antes de volver a guardar."
        confirmLabel="Descartar cambios y recargar" onConfirm={onReload} />}
    </div>
    <p className="text-sm text-muted">Este formulario guarda descripción y horas. Guardar un borrador no envía ni aprueba la hoja.</p>
    {guarded ? !action.suspended && <ConfirmAction trigger="Volver a las hojas" title="¿Dejar este borrador?"
      description="Perderás los cambios locales. Si el guardado fue incierto, consulta esta hoja al volver antes de modificarla."
      confirmLabel="Volver sin conservar cambios" onConfirm={onBack} />
      : <Button className="min-h-11 w-fit" variant="secondary" onPress={onBack}>Volver a las hojas</Button>}
    <SheetGuard dirty={guarded} />
  </section>;
}
