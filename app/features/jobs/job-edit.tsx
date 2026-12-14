import { AlertDialog, Button } from "@heroui/react";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useBlocker, useLocation, useNavigate } from "react-router";
import { ActionAlert, useNotify } from "../../components/action-feedback";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { SessionReadContext } from "../auth/session-boundary";
import type { OperationalJobDetail, UpdateJobInput } from "./job";
import { createJobsApi } from "./job-api";
import { jobMetadataLabels as labels } from "./job-field-labels";
import { jobError, jobValidationFailure, type JobFeedback } from "./job-errors";
import { JobPicker, TechnicianAssignmentWarning, type PickedRecord } from "./job-picker";
import { metadataFields, validateJobAssignments, validateUpdateJob } from "./job-validation";
import { useJobRead } from "./use-job-read";

export type JobEditMode = "edit" | "team";
const api = createJobsApi();
const draftFor = (job: OperationalJobDetail) => ({ name: job.name, location: job.location, startDate: job.startDate, endDate: job.endDate, description: job.description ?? "" });
const member = (value: OperationalJobDetail["supervisor"] | OperationalJobDetail["technicians"][number]): PickedRecord => ({
  id: value.id, label: `${value.displayName}${value.isActive ? "" : " (Cuenta inactiva)"}`,
});
const describeRead = (error: unknown) => ({ feedback: jobError(error, "read") });

function EditConfirmation({ isOpen, title, message, confirmLabel, onConfirm, onCancel }: {
  isOpen: boolean; title: string; message: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void;
}) {
  return <AlertDialog.Backdrop isOpen={isOpen} onOpenChange={open => { if (!open) onCancel(); }} isKeyboardDismissDisabled={false}>
    <AlertDialog.Container placement="center" className="max-h-full p-4">
      <AlertDialog.Dialog className="overflow-y-auto">
        <AlertDialog.Header><AlertDialog.Heading>{title}</AlertDialog.Heading></AlertDialog.Header>
        <AlertDialog.Body>{message}</AlertDialog.Body>
        <AlertDialog.Footer>
          <Button variant="secondary" className="min-h-11" onPress={onCancel}>Seguir aquí</Button>
          <Button variant="danger" className="min-h-11" onPress={onConfirm}>{confirmLabel}</Button>
        </AlertDialog.Footer>
      </AlertDialog.Dialog>
    </AlertDialog.Container>
  </AlertDialog.Backdrop>;
}

function LoadForEdit({ id, onLoad }: { id: number; onLoad: (job: OperationalJobDetail) => void }) {
  const request = useMemo(() => (signal: AbortSignal) => api.getJob(id, "management", signal), [id]);
  const { read, retry } = useJobRead(request, describeRead);
  useEffect(() => { if (read.state === "ready") onLoad(read.result); }, [read, onLoad]);
  return read.state === "error"
    ? <CollectionFeedback state="error" message={read.feedback.message} onRetry={read.feedback.recovery === "retry" ? retry : undefined} />
    : <CollectionFeedback state="loading" message={read.state === "loading" && read.slow ? "Omega está tardando en responder…" : "Cargando la obra…"} />;
}

export function JobEdit({ id, mode }: { id: number; mode: JobEditMode }) {
  const [job, setJob] = useState<OperationalJobDetail>();
  const navigate = useNavigate();
  const { state } = useLocation();
  return <div className="mt-5 grid min-w-0 gap-5">
    {!job ? <LoadForEdit id={id} onLoad={setJob} /> : job.status === "finalizada"
      ? <ActionAlert status="default">Esta obra está finalizada. Sus datos y asignaciones no se pueden modificar.</ActionAlert>
      : <JobEditForm initial={job} mode={mode} onReload={() => setJob(undefined)} />}
    {!job || job.status === "finalizada" ? <Button variant="secondary" className="min-h-11" onPress={() => void navigate(`/jobs/${id}`, { state })}>Volver a la obra</Button> : null}
  </div>;
}

function JobEditForm({ initial, mode, onReload }: { initial: OperationalJobDetail; mode: JobEditMode; onReload: () => void }) {
  const notify = useNotify();
  const [current, setCurrent] = useState(initial);
  const [draft, setDraft] = useState(() => draftFor(initial));
  const [client, setClient] = useState<PickedRecord[]>([{ id: initial.client.id, label: initial.client.name }]);
  const [supervisor, setSupervisor] = useState<PickedRecord[]>([member(initial.supervisor)]);
  const [technicians, setTechnicians] = useState<PickedRecord[]>(initial.technicians.map(member));
  const [feedback, setFeedback] = useState<JobFeedback>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<"saved" | "unchanged">();
  const [refreshing, setRefreshing] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const access = useContext(SessionReadContext);
  const navigate = useNavigate();
  const { state } = useLocation();
  const terminal = feedback?.recovery === "none" || feedback?.recovery === "return-to-list";
  const mustReload = feedback?.recovery === "refresh-and-review" || feedback?.recovery === "refresh-closed-job";
  const locked = busy || mustReload || Boolean(access?.suspended);
  const dirty = mode === "edit" ? JSON.stringify(draft) !== JSON.stringify(draftFor(current)) || client[0]?.id !== current.client.id
    : supervisor[0]?.id !== current.supervisor.id || technicians.length !== current.technicians.length ||
      technicians.some(item => !current.technicians.some(stored => stored.id === item.id));
  const inactive = mode === "team" && [current.supervisor, ...current.technicians]
    .some(item => !item.isActive && [...supervisor, ...technicians].some(selected => selected.id === item.id));
  const blocker = useBlocker(({ currentLocation, nextLocation }) => Boolean(dirty || busy || mustReload) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!dirty && !busy && !mustReload) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy, mustReload]);
  useLayoutEffect(() => {
    if (!access?.suspended && feedback) {
      const invalid = form.current?.querySelector<HTMLElement>("input[aria-invalid=true], [data-date-segment][aria-invalid=true]");
      (invalid ?? notice.current)?.focus();
    }
  }, [feedback, access?.suspended]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || locked || terminal || inactive) return;
    const session = access?.runtime.snapshot();
    if (session && (session.state !== "active" || session.suspended)) return;
    const metadata = validateUpdateJob({ ...draft, clientId: client[0]?.id ?? 0, version: current.version }, current);
    const team = validateJobAssignments({ version: current.version, supervisorId: supervisor[0]?.id, technicianIds: technicians.map(item => item.id) });
    const errors = mode === "edit" ? metadata.errors : team.errors;
    if (errors) { setFeedback(jobValidationFailure(errors, mode === "edit" ? "metadata" : "assignments").feedback); return; }
    const patch: UpdateJobInput = { version: current.version };
    if (mode === "edit") {
      const stored = { ...current, clientId: current.client.id };
      for (const field of metadataFields) {
        if (metadata.value![field] !== stored[field]) Object.assign(patch, { [field]: metadata.value![field] });
      }
      if (Object.keys(patch).length === 1) {
        setDraft(draftFor(current)); setFeedback(undefined); setSaved("unchanged"); return;
      }
    } else if (!dirty) { setFeedback(undefined); setSaved("unchanged"); return; }
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setSaved(undefined); setFeedback(undefined);
    try {
      const result = mode === "edit" ? await api.updateJob(current.id, patch, controller.signal, current)
        : await api.replaceAssignments(current.id, team.value!, controller.signal, current);
      if (controller.signal.aborted) return;
      setCurrent(result); setDraft(draftFor(result));
      setClient([{ id: result.client.id, label: result.client.name }]);
      setSupervisor([member(result.supervisor)]); setTechnicians(result.technicians.map(member)); setSaved("saved");
      notify("success", mode === "edit" ? "Datos de la obra guardados" : "Equipo de la obra guardado");
    } catch (error) {
      if (!controller.signal.aborted) {
        setFeedback(jobError(error, "update"));
        notify("danger", "No se pudo confirmar el guardado");
      }
    } finally {
      if (!controller.signal.aborted) { pending.current = null; setBusy(false); }
    }
  }

  return <form ref={form} aria-label={mode === "edit" ? "Editar datos de obra" : "Cambiar equipo de obra"} noValidate onSubmit={submit} className="grid min-w-0 gap-5">
    {!terminal && <>
      <p className="break-words"><strong>{current.jobCode}</strong> · {current.name}</p>
      <p>{mode === "edit" ? "El código y el estado no se modifican aquí. El cliente solo puede cambiar si la obra no tiene registros asociados."
        : "Selecciona el equipo completo que quedará asignado. Quitar una persona conserva su historial; dejar la lista de técnicos vacía los desasigna a todos."}</p>
      <fieldset disabled={locked} className="grid min-w-0 gap-4">
        <legend className="mb-3 font-semibold">{mode === "edit" ? "Datos de la obra" : "Equipo asignado"}</legend>
        {mode === "edit" ? <>
          <div className="grid min-w-0 gap-4 @min-[30rem]:grid-cols-2">
            {(Object.keys(labels) as (keyof typeof labels)[]).map(name => <LabeledField key={name} name={name} label={labels[name]}
              type={name.endsWith("Date") ? "date" : "text"} value={draft[name]} onChange={value => setDraft(previous => ({ ...previous, [name]: value }))}
              isDisabled={locked} isRequired={name !== "description"} validationBehavior="aria" error={feedback?.fields[name]} />)}
          </div>
          <JobPicker kind="client" selected={client} onChange={setClient} error={feedback?.fields.clientId} />
        </> : <>
          <JobPicker kind="supervisor" selected={supervisor} onChange={setSupervisor} error={feedback?.fields.supervisorId} />
          <JobPicker kind="technician" selected={technicians} onChange={setTechnicians}
            error={feedback && Object.entries(feedback.fields).filter(([key]) => key.startsWith("technicianIds")).map(([, value]) => value).join(" ")} />
          {inactive && <ActionAlert status="danger">Reemplaza o quita las cuentas inactivas antes de guardar el equipo.</ActionAlert>}
        </>}
      </fieldset>
    </>}
    {feedback && <ActionAlert status="danger" ref={notice} tabIndex={-1}>
      <p>{feedback.message}</p>
      {mustReload && <Button type="button" variant="secondary" className="min-h-11" isDisabled={Boolean(access?.suspended)} onPress={() => setRefreshing(true)}>Recargar y revisar</Button>}
    </ActionAlert>}
    {saved && !dirty && <ActionAlert status={saved === "unchanged" ? "default" : "success"}>
      {saved === "unchanged" ? "No hay cambios para guardar." : mode === "edit" ? "Datos de la obra guardados." : "Equipo de la obra guardado."}
    </ActionAlert>}
    {!terminal && mode === "team" && technicians.length === 0 && <TechnicianAssignmentWarning />}
    <div className="flex flex-wrap gap-3">
      {!terminal && <Button type="submit" className="min-h-11" isDisabled={locked || inactive || (mode === "edit" ? !client.length : !supervisor.length)}>{busy ? "Guardando…" : mode === "edit" ? "Guardar datos" : "Guardar equipo"}</Button>}
      <Button type="button" variant="secondary" className="min-h-11" onPress={() => void navigate(`/jobs/${current.id}`, { state })}>Volver a la obra</Button>
    </div>
    <EditConfirmation isOpen={!access?.suspended && refreshing} title="Recargar la obra" message="Se descartará el borrador y se cargarán los datos actuales. Revísalos antes de volver a guardar."
      confirmLabel="Descartar borrador y recargar" onCancel={() => setRefreshing(false)} onConfirm={onReload} />
    <EditConfirmation isOpen={!access?.suspended && blocker.state === "blocked"} title="Salir de la edición"
      message={busy || mustReload ? "El envío podría haberse guardado. Revisa la ficha antes de volver a modificarla." : "Si sales, perderás los cambios sin guardar."}
      confirmLabel="Salir sin conservar el borrador" onCancel={() => blocker.reset?.()} onConfirm={() => blocker.proceed?.()} />
  </form>;
}
