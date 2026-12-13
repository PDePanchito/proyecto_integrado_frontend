import { ActionAlert, useNotify } from "../../components/action-feedback";
import { Button, Description, Label, TextArea, TextField } from "@heroui/react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { LabeledField } from "../../components/labeled-field";
import { createSheetsApi, sheetBasics, sheetFeedback } from "./sheet-api";
import { sheetHours } from "./sheet-display";
import { SheetHistory } from "./sheet-history";
import { SheetSubmit } from "./sheet-submit";
import { SheetEvidenceEditor } from "./sheet-evidence-editor";
import { SheetGuard } from "./sheet-guard";
import type { ServiceSheet, SheetScope } from "./sheet";
import { useSheetWrite } from "./use-sheet-write";
import { useJobRead } from "../jobs/use-job-read";
import { SheetWorkFields } from "./sheet-work-fields";
import { sheetWork } from "./sheet-work";
import { catalogFingerprint } from "./sheet-options";

const api = createSheetsApi();
export function SheetEditor({ initial, latest, scope, closed, onBack, onReload, onDenied }: {
  initial: ServiceSheet; latest: ServiceSheet; scope: SheetScope; closed: boolean; onBack: () => void; onReload: () => void; onDenied: (message: string) => void;
}) {
  const [work, setWork] = useState(() => sheetWork(initial.currentVersion));
  const loadOptions = useCallback((signal: AbortSignal) => api.options(scope, "", 0, signal), [scope]);
  const { read: optionsRead, retry: retryOptions } = useJobRead(loadOptions, sheetFeedback);
  const options = optionsRead.state === "ready" ? optionsRead.result : undefined;
  const originalCatalog = useRef<string | undefined>(undefined);
  const onFailure = useCallback((failure: ReturnType<typeof sheetFeedback>) => {
    if (failure.recovery === "terminal") onDenied(failure.message); else setFeedback(failure);
  }, [onDenied]);
  useLayoutEffect(() => {
    if (optionsRead.state === "error" && optionsRead.recovery === "terminal") onFailure(optionsRead);
    if (options) {
      const fingerprint = catalogFingerprint(options);
      if (originalCatalog.current && originalCatalog.current !== fingerprint)
        setFeedback({ recovery: "reload", message: "Las opciones cambiaron. Recarga la hoja y revisa tus cambios." });
      originalCatalog.current ??= fingerprint;
    }
  }, [optionsRead, options, onFailure]);
  const [showEvidence, setShowEvidence] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showSubmit, setShowSubmit] = useState(false);
  const [current, setCurrent] = useState(initial);
  const [description, setDescription] = useState(initial.currentVersion.description ?? "");
  const [hours, setHours] = useState(initial.currentVersion.hours ?? "");
  const [feedback, setFeedback] = useState<ReturnType<typeof sheetFeedback>>();
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, [showEvidence, showSubmit, showHistory]);
  const notify = useNotify();
  const action = useSheetWrite(); const status = useRef<HTMLDivElement>(null);
  const workDirty = JSON.stringify(work) !== JSON.stringify(sheetWork(current.currentVersion));
  const dirty = workDirty || description !== (current.currentVersion.description ?? "") || hours !== (current.currentVersion.hours ?? "");
  const stale = latest.version > current.version;
  const mustReload = stale || feedback?.recovery === "reload";
  const editable = scope.role === "technician" && !closed && current.currentVersion.status === "draft";
  const locked = action.disabled || mustReload || feedback?.recovery === "terminal" || (workDirty && !options);
  const guarded = dirty || action.busy || mustReload;
  useLayoutEffect(() => { if (feedback || notice || stale) status.current?.focus(); }, [feedback, notice, stale]);
  function save() {
    if (locked || !editable) return;
    setNotice("");
    try { sheetBasics(description, hours); } catch (error) { setFeedback(sheetFeedback(error, true)); return; }
    setFeedback(undefined); setNotice("");
    void action.run(signal => api.updateDraft(scope, current, description, hours, work, options, signal), result => {
      setWork(sheetWork(result.currentVersion)); setCurrent(result); setDescription(result.currentVersion.description ?? ""); setHours(result.currentVersion.hours ?? "");
      if (result.version !== current.version) notify("success", "Se guardó el borrador");
      setNotice(result.version === current.version ? "No hay cambios para guardar." : "Borrador guardado.");
    }, error => {
      notify("danger", "No se pudo confirmar el guardado");
      const failure = sheetFeedback(error, true);
      if (failure.recovery === "terminal") onDenied(failure.message); else setFeedback(failure);
    }, () => setFeedback(sheetFeedback(undefined, true)));
  }
  if (showHistory) return <SheetHistory current={current} scope={scope} catalog={options} closed={closed} disabled={locked} stale={mustReload}
    onDenied={onDenied} onReload={onReload} onBack={() => setShowHistory(false)} />;
  if (showEvidence) return <SheetEvidenceEditor current={current} scope={scope} editable={editable}
    disabled={locked} stale={mustReload} onSaved={setCurrent} onDenied={onDenied} onReload={onReload} onBack={() => setShowEvidence(false)} />;
  if (showSubmit) return <SheetSubmit current={current} scope={scope} catalog={options} closed={closed} disabled={locked} stale={mustReload}
    onApproved={setCurrent} onDenied={onDenied} onReload={onReload} onBack={() => setShowSubmit(false)}
    onOpenEvidence={() => { setShowSubmit(false); setShowEvidence(true); }} />;
  const fields = <>
    {optionsRead.state === "loading" && <CollectionFeedback state="loading" message="Cargando opciones de la hoja…" />}
    {optionsRead.state === "error" && <CollectionFeedback state="error" message={optionsRead.message} onRetry={optionsRead.recovery !== "terminal" ? retryOptions : undefined} />}
    <SheetWorkFields value={work} onChange={value => { setWork(value); setNotice(""); }} options={options} scope={scope}
      editable={editable} locked={locked} suspended={action.suspended} onFailure={onFailure} />
  </>;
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
      {fields}
      <Button type="submit" className="min-h-11 w-fit" isDisabled={locked}>{action.busy ? "Guardando…" : "Guardar borrador"}</Button>
    </form> : <dl className="grid min-w-0 gap-3">
      <div><dt className="font-semibold">Descripción del trabajo</dt><dd className="whitespace-pre-wrap break-words">{current.currentVersion.description ?? "Sin informar"}</dd></div>
      <div><dt className="font-semibold">Horas trabajadas</dt><dd>{sheetHours(current.currentVersion.hours)}</dd></div>
    </dl>}
    {!editable && fields}
    <Button variant="secondary" className="min-h-11 w-fit" isDisabled={locked || dirty} onPress={() => setShowEvidence(true)}>Fotos y firma</Button>
    <Button variant="secondary" className="min-h-11 w-fit" isDisabled={locked || dirty} onPress={() => setShowHistory(true)}>Historial y correcciones</Button>
    {editable && <Button className="min-h-11 w-fit" isDisabled={locked || dirty || !options} onPress={() => setShowSubmit(true)}>Revisar y enviar</Button>}
    {current.currentVersion.approvedAt && <p>Origen automático · <time dateTime={current.currentVersion.approvedAt}>{new Intl.DateTimeFormat("es-CL", { dateStyle: "long", timeStyle: "short", timeZone: "America/Santiago" }).format(new Date(current.currentVersion.approvedAt))}</time></p>}
    {dirty && <p className="text-sm text-muted">Guarda los cambios del borrador antes de abrir fotos y firma.</p>}
    <div ref={status} tabIndex={-1} className="grid gap-3">
      {(feedback || stale) && <CollectionFeedback state="error" message={stale ? "La hoja cambió desde que la abriste. Recarga y revisa antes de guardar." : feedback!.message} />}
      {notice && !feedback && !stale && <ActionAlert status={notice === "Borrador guardado." ? "success" : "default"}>{notice}</ActionAlert>}
      {mustReload && !action.suspended && <ConfirmAction trigger="Recargar y revisar" title="¿Recargar la hoja?"
        description="Se descartarán los cambios locales y se leerá la hoja guardada. Revísala antes de volver a guardar."
        confirmLabel="Descartar cambios y recargar" onConfirm={onReload} />}
    </div>
    <p className="text-sm text-muted">{current.currentVersion.status === "approved" ? "Esta versión está protegida. Puedes consultar sus datos y evidencias." : "Este formulario guarda descripción, horas, checklist y materiales. Guardar un borrador no envía ni aprueba la hoja."}</p>
    {guarded ? !action.suspended && <ConfirmAction trigger="Volver a las hojas" title="¿Dejar este borrador?"
      description="Perderás los cambios locales. Si el guardado fue incierto, consulta esta hoja al volver antes de modificarla."
      confirmLabel="Volver sin conservar cambios" onConfirm={onBack} />
      : <Button className="min-h-11 w-fit" variant="secondary" onPress={onBack}>Volver a las hojas</Button>}
    <SheetGuard dirty={guarded} />
  </section>;
}
