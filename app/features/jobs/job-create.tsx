import { Button } from "@heroui/react";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, useBlocker } from "react-router";
import { ActionAlert, useNotify } from "../../components/action-feedback";
import { LabeledField } from "../../components/labeled-field";
import { SessionReadContext } from "../auth/session-boundary";
import { createJobsApi } from "./job-api";
import { jobCreateLabels as labels } from "./job-field-labels";
import { jobError, jobValidationFailure, type JobFeedback } from "./job-errors";
import type { CreateJobInput } from "./job";
import { JobPicker, TechnicianAssignmentWarning, type PickedRecord } from "./job-picker";
import { registerLinkStyle } from "./job-pagination";
import { validateCreateJob } from "./job-validation";

const api = createJobsApi();
const empty = { jobCode: "", name: "", location: "", startDate: "", endDate: "", description: "" };

export function JobCreate() {
  const notify = useNotify();
  const [draft, setDraft] = useState(empty);
  const [client, setClient] = useState<PickedRecord[]>([]);
  const [supervisor, setSupervisor] = useState<PickedRecord[]>([]);
  const [technicians, setTechnicians] = useState<PickedRecord[]>([]);
  const [feedback, setFeedback] = useState<JobFeedback>();
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [saved, setSaved] = useState<number>();
  const pending = useRef<AbortController | null>(null);
  const attempt = useRef<{ key: string; input: CreateJobInput } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const cancel = useRef<HTMLAnchorElement>(null);
  const leaving = useRef<HTMLElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const access = useContext(SessionReadContext);
  const locked = busy || uncertain || Boolean(saved) || Boolean(access?.suspended);
  const dirty = !saved && (Object.values(draft).some(Boolean) || client.length > 0 || supervisor.length > 0 || technicians.length > 0);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => Boolean(dirty) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => () => pending.current?.abort(), []);
  useLayoutEffect(() => {
    if (blocker.state === "blocked") leaving.current?.focus();
  }, [blocker.state]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useLayoutEffect(() => {
    if (!access?.suspended && feedback) {
      const invalid = form.current?.querySelector<HTMLElement>("input[aria-invalid=true], [data-date-segment][aria-invalid=true]");
      (invalid ?? notice.current)?.focus();
    }
  }, [feedback, access?.suspended]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || saved || access?.suspended) return;
    const snapshot = access?.runtime.snapshot();
    if (snapshot && (snapshot.state !== "active" || snapshot.suspended)) return;
    if (!uncertain) {
      const checked = validateCreateJob({ ...draft, clientId: client[0]?.id, supervisorId: supervisor[0]?.id,
        technicianIds: technicians.map(item => item.id) });
      if (!checked.value) { setFeedback(jobValidationFailure(checked.errors!, "create").feedback); return; }
      attempt.current = { key: crypto.randomUUID(), input: checked.value };
    }
    if (!attempt.current) return;
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setFeedback(undefined);
    try {
      const result = await api.createJob(attempt.current.input, attempt.current.key, controller.signal);
      if (!controller.signal.aborted) {
        setSaved(result.id); setUncertain(false); attempt.current = null;
        notify("success", "Obra creada");
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const failure = jobError(error, "create");
      setFeedback(failure); setUncertain(failure.recovery === "retry-same-create");
      notify("danger", "No se pudo confirmar el guardado");
      if (failure.recovery !== "retry-same-create") attempt.current = null;
    } finally {
      if (!controller.signal.aborted) { pending.current = null; setBusy(false); }
    }
  }
  return <form ref={form} aria-label="Crear obra" noValidate onSubmit={submit} className="mt-5 grid min-w-0 gap-5">
    <p>La obra se crea en proceso. Finanzas puede vincular un presupuesto aprobado desde la ficha de la obra.</p>
    <fieldset disabled={locked} className="grid min-w-0 gap-4 @min-[30rem]:grid-cols-2">
      <legend className="mb-3 font-semibold">Datos de la obra</legend>
      {(Object.keys(labels) as (keyof typeof labels)[]).map(name => <LabeledField key={name} name={name} label={labels[name]}
        type={name.endsWith("Date") ? "date" : "text"} value={draft[name]} onChange={value => setDraft(previous => ({ ...previous, [name]: value }))}
        isDisabled={locked} isRequired={name !== "description"} validationBehavior="aria" error={feedback?.fields[name]}
        className="min-w-0 [&_input]:min-w-0 [&_input]:w-full" hint={name === "jobCode" ? "Hasta 40 letras mayúsculas, números, guiones o guiones bajos. No se modifica después de crear." : undefined} />)}
    </fieldset>
    <fieldset disabled={locked} className="grid min-w-0 gap-4">
      <legend className="mb-3 font-semibold">Cliente y equipo</legend>
      <JobPicker kind="client" selected={client} onChange={setClient} error={feedback?.fields.clientId} />
      <JobPicker kind="supervisor" selected={supervisor} onChange={setSupervisor} error={feedback?.fields.supervisorId} />
      <JobPicker kind="technician" selected={technicians} onChange={setTechnicians}
        error={feedback && Object.entries(feedback.fields).filter(([key]) => key.startsWith("technicianIds")).map(([, value]) => value).join(" ")} />
    </fieldset>
    {feedback && <ActionAlert status="danger" ref={notice} tabIndex={-1}>
      <p>{uncertain ? "No pudimos confirmar si se creó la obra. Reintenta el envío original sin cambiar sus datos." : feedback.message}</p>
      {feedback.recovery === "find-existing-job" && <Link className={registerLinkStyle}
        to={`/jobs?q=${encodeURIComponent(draft.jobCode.trim())}`}>Buscar obra existente</Link>}
    </ActionAlert>}
    {technicians.length === 0 && <TechnicianAssignmentWarning />}
    {saved ? <ActionAlert status="success" title="Obra creada correctamente.">
      <Link className={registerLinkStyle} to={`/jobs/${saved}`}>Ver obra creada</Link>
    </ActionAlert> :
      <Button type="submit" className="min-h-11" isDisabled={busy || Boolean(access?.suspended) || !client.length || !supervisor.length}>
        {busy ? "Guardando…" : uncertain ? "Reintentar envío original" : "Crear obra"}
      </Button>}
    <Link ref={cancel} className={registerLinkStyle} to="/jobs?status=en_proceso">{saved ? "Volver a obras" : "Cancelar"}</Link>
    {blocker.state === "blocked" && <section ref={leaving} tabIndex={-1} role="alertdialog" aria-label="Salir de la creación" aria-modal="false" className="grid gap-3 rounded-xl border border-warning p-4">
      <p>{busy || uncertain ? "El envío podría haberse guardado. Si sales, busca el código de obra antes de crearla nuevamente." : "Si sales, perderás los datos sin guardar."}</p>
      <Button type="button" variant="secondary" className="min-h-11" onPress={() => { blocker.reset(); cancel.current?.focus(); }}>Seguir aquí</Button>
      <Button type="button" variant="danger" className="min-h-11" onPress={() => blocker.proceed()}>Salir sin conservar el formulario</Button>
    </section>}
  </form>;
}
