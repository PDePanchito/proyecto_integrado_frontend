import { Button } from "@heroui/react";
import { useContext, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Link, UNSAFE_DataRouterContext, useLocation, useNavigate, useNavigation, useSearchParams } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { RecordTable } from "../../components/record-table";
import type { RecordTableColumns } from "../../components/record-table.types";
import { AppError } from "../../lib/http/errors";
import { SessionReadContext } from "../auth/session-boundary";
import { createJobsApi } from "./job-api";
import { jobError, jobValidationFailure, type JobFeedback } from "./job-errors";
import { JobPagination, registerLinkStyle } from "./job-pagination";
import { jobPageSize } from "./job-query";
import { assignmentFields, readRegisterQuery, registerFields, registerHref, statusHref, withoutFilters } from "./job-register-query";
import type { ValidationIssues } from "./job-validation";
import type { JobFilters, JobPage, JobReadRole, JobStatus, JobSummary } from "./job";

const labels = {
  q: "Buscar por código, nombre o cliente",
  clientId: "ID de cliente", from: "Desde", to: "Hasta",
  supervisorId: "ID de supervisor", technicianId: "ID de técnico",
};
const statuses = { en_proceso: "En proceso", finalizada: "Finalizadas" };
const tabs = ["en_proceso", "finalizada", undefined] as const;
const jobsApi = createJobsApi();
const invalidFilters = "Revisa los filtros indicados.";

type Row = Omit<JobSummary, "id"> & { id: string };
const columns: RecordTableColumns<Row> = [
  { id: "jobCode", label: "Código", render: row => <span className="whitespace-nowrap">{row.jobCode}</span> },
  { id: "name", label: "Nombre", cellClassName: "min-w-40", render: row => row.name },
  { id: "client", label: "Cliente", cellClassName: "min-w-36", render: row => row.client.name },
  { id: "location", label: "Ubicación", cellClassName: "min-w-36", render: row => row.location },
  { id: "dates", label: "Fechas planificadas", render: row =>
    <><span className="whitespace-nowrap">{civilDate(row.startDate)} –</span>{" "}
      <span className="whitespace-nowrap">{civilDate(row.endDate)}</span></> },
  { id: "status", label: "Estado", render: row =>
    <span className="whitespace-nowrap">{row.status === "en_proceso" ? "En proceso" : "Finalizada"}</span> },
];
const supervisedColumns: RecordTableColumns<Row> = [
  ...columns, { id: "supervisor", label: "Supervisor", render: row => row.supervisor!.displayName },
];

function civilDate(date: string) {
  return date.split("-").reverse().join("-");
}

type ReadState =
  | { state: "loading"; slow: boolean }
  | { state: "ready"; result: JobPage<JobSummary> }
  | { state: "error"; feedback: JobFeedback; forbidden: boolean };

function useRegisterRead(filters: JobFilters | undefined, role: JobReadRole, pending: boolean) {
  const { router } = useContext(UNSAFE_DataRouterContext)!;
  const session = useContext(SessionReadContext);
  const runtime = session?.runtime;
  const paused = pending || session?.suspended;
  const locationKey = useLocation().key;
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ attempt: number; value: ReadState }>();
  useLayoutEffect(() => {
    if (paused) {
      setSettled(undefined);
      return;
    }
    if (!filters) return;
    const controller = new AbortController();
    const { signal } = controller;
    const notice = setTimeout(() => setSettled({ attempt, value: { state: "loading", slow: true } }), 4_000);
    const cancel = () => {
      controller.abort();
      clearTimeout(notice);
    };
    // Router notifications are synchronous, even when React defers the navigation commit.
    const unsubscribe = router.subscribe(({ location, navigation }) => {
      if (navigation.state !== "idle" || location.key !== locationKey) cancel();
    });
    // A stale 401 can end the session before React commits the suspended outlet.
    const unsubscribeSession = runtime?.subscribe(() => {
      const access = runtime.snapshot();
      if (access.state !== "active") cancel();
      else if (access.suspended) {
        cancel();
        // Restart even if React batches a fast verification with the suspension.
        setAttempt(n => n + 1);
      }
    });
    void jobsApi.listJobs(filters, role, signal).then(
      result => {
        if (!signal.aborted) setSettled({ attempt, value: { state: "ready", result } });
      },
      error => {
        if (!signal.aborted) setSettled({ attempt, value: {
          state: "error", feedback: jobError(error, "query"),
          forbidden: error instanceof AppError && error.status === 403 && error.code !== "REQUEST_ORIGIN_REJECTED",
        } });
      },
    ).finally(() => clearTimeout(notice));
    return () => {
      unsubscribe();
      unsubscribeSession?.();
      cancel();
    };
  }, [attempt, filters, role, paused, runtime, router, locationKey]);
  const read: ReadState = settled?.attempt === attempt ? settled.value : { state: "loading", slow: false };
  return { read, retry: () => setAttempt(n => n + 1) };
}

export function JobList({ role }: { role: JobReadRole }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const pending = useNavigation().state !== "idle";
  const [{ parsed, invalid }] = useState(() => readRegisterQuery(params, role));
  const { read, retry } = useRegisterRead(invalid.size ? undefined : parsed.value, role, pending);
  const [submitted, setSubmitted] = useState<JobFeedback>();
  const form = useRef<HTMLFormElement>(null);
  const edited = useRef(new Set<string>());
  const resultRegion = useRef<HTMLElement>(null);
  const focusError = submitted ?? (read.state === "error" ? read.feedback : undefined);
  useLayoutEffect(() => {
    if (focusError) form.current!.querySelector<HTMLElement>("input[aria-invalid=true]")?.focus();
  }, [focusError]);

  const editable = registerFields(role);
  const active = parsed.value?.status;
  const invalidUrl = invalid.size > 0;
  const displayedError = submitted ?? (invalidUrl
    ? jobValidationFailure(parsed.errors ?? {}, "jobs").feedback
    : read.state === "error" ? read.feedback : undefined);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = new URLSearchParams(params);
    const controls = event.currentTarget.elements;
    const nativeErrors: ValidationIssues = {};
    for (const name of editable) {
      const input = controls.namedItem(name) as HTMLInputElement;
      if (name === "from" || name === "to") {
        if (input.validity.badInput) nativeErrors[`query.${name}`] = "INVALID_FORMAT";
      }
      // The input shows at most one value and may sanitize it. Only edits replace the URL values.
      if (!edited.current.has(name)) continue;
      if (input.value === "") draft.delete(name);
      else draft.set(name, input.value);
    }
    const { parsed, invalid } = readRegisterQuery(draft, role);
    if (invalid.size || Object.keys(nativeErrors).length) {
      setSubmitted(jobValidationFailure({ ...parsed.errors, ...nativeErrors }, "jobs").feedback);
      return;
    }
    draft.delete("page");
    if (draft.toString() === params.toString()) {
      setSubmitted(undefined);
      return;
    }
    void navigate(registerHref(draft));
  }

  function results() {
    if (pending) return <CollectionFeedback state="loading" message="Cargando obras…" />;
    if (invalidUrl) return <Link className={registerLinkStyle} to={registerHref(withoutFilters(params, invalid))}>
      Quitar filtros inválidos
    </Link>;
    if (read.state === "loading") return <CollectionFeedback state="loading"
      message={read.slow ? "Omega está tardando en responder…" : "Cargando obras…"} />;
    if (read.state === "error") {
      const forbidden = read.forbidden && assignmentFields.some(name => params.has(name));
      return <>
        <CollectionFeedback state="error" message={read.feedback.message} onRetry={() => {
          resultRegion.current!.focus();
          retry();
        }} />
        {forbidden && <Link className={registerLinkStyle} to={registerHref(withoutFilters(params, assignmentFields))}>
          Quitar filtros de asignación
        </Link>}
      </>;
    }
    const { items, total, limit, offset } = read.result;
    if (total === 0) return <CollectionFeedback state="empty" title="Sin resultados"
      message={params.size > Number(params.has("page"))
        ? "No hay obras que coincidan con los filtros." : "No hay obras para mostrar."} />;
    return <>
      {items.length > 0 && <RecordTable label="Registro de obras"
        columns={role === "management" || role === "supervisor" ? supervisedColumns : columns}
        rows={items.map(item => ({ ...item, id: String(item.id) }))} />}
      <JobPagination params={params} page={offset / jobPageSize + 1} total={total} limit={limit} pastEnd={!items.length} />
    </>;
  }

  return <div className="mt-5 grid min-w-0 gap-4">
    {!invalidUrl && <nav aria-label="Estado de las obras" className="flex flex-wrap gap-2">
      {tabs.map((status: JobStatus | undefined) => <Link key={status ?? "all"} to={statusHref(params, status)}
        aria-current={active === status ? "page" : undefined}
        onClick={active === status && parsed.value?.offset === 0 ? event => event.preventDefault() : undefined}
        className={`${registerLinkStyle} aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground`}>
        {status ? statuses[status] : "Todas"}
      </Link>)}
    </nav>}
    <form className="grid min-w-0 gap-3" ref={form} onSubmit={apply} noValidate aria-label="Filtros de obras">
      <div className="grid min-w-0 grid-cols-1 gap-3 @min-[30rem]:grid-cols-2">
        {editable.map(name => <LabeledField key={name} name={name} label={labels[name]}
          className="min-w-0 w-full [&_input]:min-w-0 [&_input]:w-full"
          type={name === "from" || name === "to" ? "date" : "text"}
          inputMode={name.endsWith("Id") ? "numeric" : undefined}
          onChange={() => edited.current.add(name)}
          defaultValue={params.get(name) ?? ""} error={displayedError?.fields[`query.${name}`]} />)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" className="min-h-11">Aplicar filtros</Button>
        {!invalidUrl && params.size > 0 && <Link className={registerLinkStyle} to="/jobs">Limpiar filtros</Link>}
      </div>
    </form>
    {submitted
      ? <CollectionFeedback state="error" message={submitted.message} />
      : invalidUrl && <CollectionFeedback state="error" message={invalidFilters} />}
    <section ref={resultRegion} tabIndex={-1} aria-label="Resultados de obras" className="grid min-w-0 gap-4">
      {results()}
    </section>
  </div>;
}
