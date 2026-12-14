import { canReadSheets } from "../sheets/sheet";
import { Button } from "@heroui/react";
import { useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { JobFiles } from "../files/job-files";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { AppError } from "../../lib/http/errors";
import { OfflineRetryNoticeContext } from "../connectivity/connection-notice";
import { JobCostsPanel } from "../costing/job-costs-panel";
import type { JobAssignment, JobDetail as JobRecord, JobReadRole } from "./job";
import { createJobsApi } from "./job-api";
import { jobError } from "./job-errors";
import { registerLinkStyle } from "./job-pagination";
import { useJobRead } from "./use-job-read";

const jobsApi = createJobsApi();
const closureFormat = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short", hourCycle: "h23",
});
// Keep unbreakable server text inside the field when it is wider than the card.
const valuesStyle = "min-w-0 overflow-x-auto";
const detailStyle = "mt-5 grid min-w-0 gap-4 break-normal hyphens-none";
const groupsStyle = "grid min-w-0 gap-3 @min-[30rem]:grid-cols-2";

function dateOnly(value: string) {
  return <time className="whitespace-nowrap" dateTime={value}>{value.split("-").reverse().join("-")}</time>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0">
    <dt className="text-sm text-muted">{label}</dt>
    <dd className={valuesStyle}>{children}</dd>
  </div>;
}

function Member({ assignment }: { assignment: JobAssignment }) {
  return <>{assignment.displayName}{!assignment.isActive && <> <span className="text-muted">(Cuenta inactiva)</span></>}</>;
}

function DetailRecord({ job }: { job: JobRecord }) {
  return <>
    <section aria-labelledby="job-identification">
      <h2 id="job-identification" className="mb-2 text-lg font-semibold">Datos de la obra</h2>
      <dl className={groupsStyle}>
        <Field label="Código"><span className="whitespace-nowrap">{job.jobCode}</span></Field>
        <Field label="Nombre">{job.name}</Field>
        <Field label="Cliente">{job.client.name}</Field>
        <Field label="Ubicación">{job.location}</Field>
        <Field label="Descripción">{job.description ?? "Sin descripción registrada"}</Field>
        <Field label="Estado">{job.status === "finalizada" ? "Finalizada" : "En proceso"}</Field>
        <Field label="Inicio planificado">{dateOnly(job.startDate)}</Field>
        <Field label="Término planificado">{dateOnly(job.endDate)}</Field>
        {job.status === "finalizada" && <Field label="Fecha de cierre">{job.closedAt
          ? <time dateTime={job.closedAt}>{closureFormat.format(new Date(job.closedAt))}</time>
          : "Sin fecha de cierre registrada"}</Field>}
        <Field label="Presupuesto">{job.budgetId ? `Presupuesto n.º ${job.budgetId} vinculado` : "Sin presupuesto vinculado"}</Field>
      </dl>
    </section>
    {job.supervisor && <section aria-labelledby="job-team">
      <h2 id="job-team" className="mb-2 text-lg font-semibold">Equipo actual</h2>
      <dl className={groupsStyle}>
        <Field label="Supervisor"><Member assignment={job.supervisor} /></Field>
        <Field label="Técnicos">{job.technicians.length > 0
          ? <ul className="list-disc pl-5">{job.technicians.map(assignment =>
            <li key={assignment.id}><Member assignment={assignment} /></li>)}</ul>
          : "Sin técnicos asignados"}</Field>
      </dl>
    </section>}
  </>;
}

function describeError(error: unknown) {
  return { feedback: jobError(error, "read") };
}

const offlineFeedback = describeError(new AppError("NETWORK", "cargar la obra", "")).feedback;

export function JobDetail({ id, userId, role, outletVisible }: { id: number; userId: number; role: JobReadRole; outletVisible: boolean }) {
  const [showCosts, setShowCosts] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [filesClosed, setFilesClosed] = useState(false);
  const { state } = useLocation();
  const navigate = useNavigate();
  const fromAgenda = typeof state?.agendaSearch === "string";
  const search: unknown = fromAgenda ? state.agendaSearch : state?.registerSearch;
  // Only the query is retained. The pathname is fixed, even for manipulated history state.
  const register = {
    pathname: fromAgenda ? "/agenda" : "/jobs",
    search: typeof search === "string" && search.startsWith("?") && !search.includes("#") ? search : "",
  };
  const request = useMemo(() => (signal: AbortSignal) => jobsApi.getJob(id, role, signal), [id, role]);
  const { read, pending, offline, interrupted, retry } = useJobRead(request, describeError, true);
  // Keep the upload mounted while the parent read is suspended/revalidating.
  // SessionBoundary and the route key still destroy it on session/job departure.
  useLayoutEffect(() => {
    if (read.state === "ready") setFilesClosed(read.result.status === "finalizada");
    else if (read.state === "error" && ["none", "return-to-list", "sign-in"].includes(read.feedback.recovery)) setShowFiles(false);
  }, [read]);
  const region = useRef<HTMLElement>(null);
  const feedback = pending ? undefined : interrupted ? offlineFeedback : read.state === "error" ? read.feedback : undefined;
  const showOffline = offline && interrupted && !pending;
  const setOfflineRetryVisible = useContext(OfflineRetryNoticeContext);
  useLayoutEffect(() => {
    if (!showOffline || !setOfflineRetryVisible) return;
    setOfflineRetryVisible(true);
    return () => setOfflineRetryVisible(false);
  }, [showOffline, setOfflineRetryVisible]);
  useLayoutEffect(() => {
    if ((outletVisible && feedback) || showOffline) region.current!.focus();
  }, [outletVisible, feedback, showOffline]);

  const results = <section ref={region} aria-label="Detalle de la obra" tabIndex={-1}
      className="grid min-w-0 gap-4 [&_[role=alert]]:min-w-0 [&_[role=alert]]:max-w-full [&_[role=status]]:flex-wrap [&_button]:h-auto [&_button]:max-w-full [&_button]:whitespace-normal">
      {feedback
        ? <CollectionFeedback state="error" message={feedback.message} onRetry={feedback.recovery === "retry" ? () => {
          region.current!.focus();
          retry();
        } : undefined} />
        : read.state === "ready" ? <>
          <DetailRecord job={read.result} />
          {role === "finance" && <Link className={`${registerLinkStyle} w-fit`} state={state} to={`/jobs/${id}/budget`}>
            {read.result.status === "finalizada" ? "Consultar presupuesto" : "Gestionar presupuesto"}
          </Link>}
          {(["management", "supervisor", "technician"] as JobReadRole[]).includes(role) && !showFiles &&
            <Button variant="secondary" className="min-h-11 w-fit" onPress={() => setShowFiles(true)}>Ver fotos y archivos</Button>}
          {canReadSheets(role) &&
            <Link className={`${registerLinkStyle} w-fit`} to={`/jobs/${id}/sheets`}>Hojas de servicio</Link>}
          {role === "management" && read.result.status === "en_proceso" && <div className="flex flex-wrap gap-3">
            <Button variant="secondary" className="min-h-11" onPress={() => void navigate(`/jobs/${id}/edit`, { state })}>Editar datos</Button>
            <Button variant="secondary" className="min-h-11" onPress={() => void navigate(`/jobs/${id}/team`, { state })}>Cambiar equipo</Button>
          </div>}
          {role === "management" && !showCosts &&
            <Button variant="secondary" className="min-h-11 w-fit" onPress={() => setShowCosts(true)}>Ver costos de la obra</Button>}
        </>
          : <CollectionFeedback state="loading" message={read.state === "loading" && read.slow
            ? "Omega está tardando en responder…" : "Cargando la obra…"} />}
      {role === "management" && showCosts && <div hidden={!outletVisible || read.state !== "ready" || Boolean(feedback)}>
        <JobCostsPanel jobId={id} onRefreshJob={retry} />
      </div>}
    </section>;

  // The protected outlet is hidden offline. Only the generic retry UI can
  // leave it, never a record, link with history state, or session data.
  return <>
    <div className={detailStyle}>
      <Link className={`${registerLinkStyle} w-fit max-w-full`} to={register}>{fromAgenda ? "Volver a la agenda" : "Volver al registro"}</Link>
      {!showOffline && results}
      <div hidden={!outletVisible || read.state !== "ready" || Boolean(feedback)}>
        {showFiles && <JobFiles jobId={id} userId={userId} role={role} closed={filesClosed} />}
      </div>
    </div>
    {showOffline && createPortal(results, document.getElementById("contenido")!)}
  </>;
}
