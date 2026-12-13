import { useNotify } from "../../components/action-feedback";
import { Button } from "@heroui/react";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { createJobsApi } from "../jobs/job-api";
import { jobError } from "../jobs/job-errors";
import { registerLinkStyle } from "../jobs/job-pagination";
import { useJobRead } from "../jobs/use-job-read";
import { createSheetsApi, SheetFailure, sheetFeedback } from "./sheet-api";
import { SessionReadContext } from "../auth/session-boundary";
import { SheetEditor } from "./sheet-editor";
import { SheetGuard } from "./sheet-guard";
import { canReadSheets, type ServiceSheet, type SheetScope } from "./sheet";
import { useSheetWrite } from "./use-sheet-write";

const api = createSheetsApi(), jobs = createJobsApi();
const describe = (error: unknown) => sheetFeedback(error);
const describeJob = (error: unknown) => jobError(error, "read");
const date = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" });

function ProtectedRead({ ready, children }: { ready: boolean; children: ReactNode }) {
  const access = useContext(SessionReadContext);
  return <div hidden={!ready}><SessionReadContext.Provider value={access ? { ...access, suspended: access.suspended || !ready } : null}>
    {children}
  </SessionReadContext.Provider></div>;
}
function CreateDraft({ scope, closed, onCreated, onPending, onDiscard, onDenied, onRefreshJob }: { scope: SheetScope; closed: boolean; onCreated: (id: number) => void; onPending: (value: boolean) => void; onDiscard: () => void; onDenied: (message: string) => void; onRefreshJob: () => void }) {
  const [operation, setOperation] = useState<ReturnType<typeof api.prepareCreate>>();
  const [error, setError] = useState("");
  const notify = useNotify();
  const action = useSheetWrite();
  useEffect(() => { onPending(Boolean(operation)); }, [operation, onPending]);
  const feedback = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (error) feedback.current?.focus(); }, [error]);
  function create() {
    if (action.disabled || closed) return;
    const attempt = operation ?? api.prepareCreate(scope); setOperation(attempt); setError("");
    void action.run(attempt.send, sheet => { setOperation(undefined); notify("success", "Borrador creado"); onCreated(sheet.id); },
      failure => {
        notify("danger", "No se pudo confirmar la creación del borrador");
        const feedback = sheetFeedback(failure);
        if (feedback.recovery === "terminal") onDenied(feedback.message);
        else {
          setError(`${feedback.message} Reintenta esta misma creación o consulta las hojas antes de crear otra.`);
          if (failure instanceof SheetFailure && failure.code === "JOB_CLOSED") onRefreshJob();
        }
      },
      () => setError("La creación se interrumpió. Reintenta esta misma creación para evitar duplicados."));
  }
  return <div className="grid gap-3">
    {closed && <p>La obra está finalizada. No admite nuevos borradores.</p>}
    <Button className="min-h-11 w-fit" isDisabled={action.disabled || closed} onPress={create}>
      {action.busy ? "Creando borrador…" : operation ? "Reintentar misma creación" : "Crear borrador"}
    </Button>
    {error && <div ref={feedback} tabIndex={-1}><CollectionFeedback state="error" message={error} /></div>}
    {operation && !action.busy && !action.suspended && <ConfirmAction trigger="Dejar de reintentar" title="¿Dejar esta creación pendiente?"
      description="La hoja podría haberse creado. Consulta y actualiza las hojas antes de iniciar otra creación."
      confirmLabel="Consultar las hojas" onConfirm={() => { setOperation(undefined); setError(""); onDiscard(); }} />}
    <SheetGuard dirty={Boolean(operation)} />
  </div>;
}
function SheetList({ scope, closed, onOpen, onDenied, onRefreshJob }: { scope: SheetScope; closed: boolean; onOpen: (id: number) => void; onDenied: (message: string) => void; onRefreshJob: () => void }) {
  const [offset, setOffset] = useState(0);
  const [creating, setCreating] = useState(false);
  const request = useMemo(() => (signal: AbortSignal) => api.list(scope, offset, signal), [scope, offset]);
  const { read, retry } = useJobRead(request, describe);
  const heading = useRef<HTMLHeadingElement>(null);
  function refresh() { setOffset(0); retry(); heading.current?.focus(); }
  return <section className="grid min-w-0 gap-4" aria-label="Hojas de esta obra">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold">Hojas de esta obra</h2>
      <Button variant="secondary" className="min-h-11" onPress={refresh}>Actualizar hojas</Button>
    </div>
    {scope.role === "technician" && <CreateDraft scope={scope} closed={closed} onCreated={onOpen} onPending={setCreating} onDiscard={refresh} onDenied={onDenied} onRefreshJob={onRefreshJob} />}
    {read.state === "loading" ? <CollectionFeedback state="loading" message={read.slow ? "Omega está tardando en responder…" : "Cargando hojas…"} />
      : read.state === "error" ? <CollectionFeedback state="error" message={read.message} onRetry={read.recovery === "retry" ? retry : undefined} />
      : <>
        {read.result.items.length === 0 ? <CollectionFeedback state="empty" title="Sin hojas en esta página" message="Consulta otra página o actualiza para volver al inicio del listado." />
          : <ul className="grid min-w-0 gap-3 sm:grid-cols-2">{read.result.items.map(sheet => <li key={sheet.id}
            className="grid min-w-0 gap-2 rounded-xl border border-separator p-4">
            <h3 className="font-semibold">Hoja {sheet.id}</h3>
            <p>{sheet.status === "approved" ? "Aprobada automáticamente" : "Borrador"}</p>
            <p className="break-words text-sm">{sheet.author.displayName}</p>
            <time dateTime={sheet.createdAt} className="text-sm text-muted">{date.format(new Date(sheet.createdAt))}</time>
            <Button className="min-h-11 w-fit" variant="secondary" isDisabled={creating} onPress={() => onOpen(sheet.id)}>Abrir hoja {sheet.id}</Button>
          </li>)}</ul>}
        <nav aria-label="Páginas de hojas" className="flex flex-wrap items-center gap-3">
          <Button className="min-h-11" variant="secondary" isDisabled={offset === 0} onPress={() => { setOffset(n => n - 20); heading.current?.focus(); }}>Anterior</Button>
          <span>Página {offset / 20 + 1} · {read.result.total} hojas</span>
          <Button className="min-h-11" variant="secondary" isDisabled={offset + 20 >= read.result.total || offset > 2147483627}
            onPress={() => { setOffset(n => n + 20); heading.current?.focus(); }}>Siguiente</Button>
        </nav>
      </>}
  </section>;
}
function SheetSelection({ scope, id, closed, onBack, onDenied, onRefreshJob }: { scope: SheetScope; id: number; closed: boolean; onBack: () => void; onDenied: (message: string) => void; onRefreshJob: () => void }) {
  const [initial, setInitial] = useState<ServiceSheet>(); const [generation, setGeneration] = useState(0);
  const request = useMemo(() => (signal: AbortSignal) => api.get(scope, id, signal), [scope, id]);
  const { read, retry } = useJobRead(request, describe);
  useLayoutEffect(() => {
    if (read.state === "ready" && !initial) setInitial(read.result);
    if (read.state === "error" && read.recovery === "terminal") setInitial(undefined);
  }, [read, initial]);
  return <>
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={read.recovery === "retry" ? retry : undefined} />}
    {read.state === "loading" && <CollectionFeedback state="loading" message={read.slow ? "Omega está tardando en responder…" : "Cargando hoja…"} />}
    <ProtectedRead ready={read.state === "ready"}>
      {initial && <SheetEditor key={generation} initial={initial} latest={read.state === "ready" ? read.result : initial}
        scope={scope} closed={closed} onBack={onBack} onDenied={onDenied} onReload={() => { onRefreshJob(); setInitial(undefined); setGeneration(n => n + 1); retry(); }} />}
    </ProtectedRead>
    {!initial && read.state !== "ready" && <Button className="min-h-11" variant="secondary" onPress={onBack}>Volver al listado</Button>}
  </>;
}
export function SheetWorkspace({ scope }: { scope: SheetScope }) {
  const request = useMemo(() => (signal: AbortSignal) => canReadSheets(scope.role) ? jobs.getJob(scope.jobId, scope.role, signal) : Promise.reject(new Error("Forbidden sheet role")), [scope]);
  const { read, retry } = useJobRead(request, describeJob);
  const [denied, setDenied] = useState<string>();
  const [closed, setClosed] = useState<boolean>(); const [selected, setSelected] = useState<number>();
  useLayoutEffect(() => {
    if (read.state === "ready") setClosed(read.result.status === "finalizada");
    if (read.state === "error" && read.recovery !== "retry") { setClosed(undefined); setSelected(undefined); }
  }, [read]);
  function deny(message: string) { setDenied(message); setClosed(undefined); setSelected(undefined); }
  return <div className="mt-5 grid min-w-0 gap-5">
    <Link className={`${registerLinkStyle} w-fit`} to={`/jobs/${scope.jobId}`}>Volver a la obra</Link>
    {denied && <CollectionFeedback state="error" message={denied} />}
    {!denied && read.state === "loading" && <CollectionFeedback state="loading" message="Cargando la obra…" />}
    {!denied && read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={read.recovery === "retry" ? retry : undefined} />}
    <ProtectedRead ready={read.state === "ready"}>
      {!denied && closed !== undefined && (selected ? <SheetSelection key={selected} scope={scope} id={selected} closed={closed} onBack={() => setSelected(undefined)} onDenied={deny} onRefreshJob={retry} />
        : <SheetList scope={scope} closed={closed} onOpen={setSelected} onDenied={deny} onRefreshJob={retry} />)}
    </ProtectedRead>
  </div>;
}
