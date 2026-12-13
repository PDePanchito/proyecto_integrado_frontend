import { Button } from "@heroui/react";
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { RecordTable } from "../../components/record-table";
import type { RecordTableColumns } from "../../components/record-table.types";
import { AppError } from "../../lib/http/errors";
import { createJobsApi } from "./job-api";
import { jobError, jobValidationFailure, type JobFeedback } from "./job-errors";
import { JobPagination, registerLinkStyle } from "./job-pagination";
import { jobPageSize } from "./job-query";
import { assignmentFields, readRegisterQuery, registerFields, registerHref, statusHref, withoutFilters } from "./job-register-query";
import type { ValidationIssues } from "./job-validation";
import type { JobReadRole, JobStatus, JobSummary } from "./job";
import { useJobRead } from "./use-job-read";

const labels = {
  q: "Buscar por código, nombre o cliente",
  clientId: "ID de cliente", from: "Desde", to: "Hasta",
  supervisorId: "ID de supervisor", technicianId: "ID de técnico",
};
const statuses = { en_proceso: "En proceso", finalizada: "Finalizadas" };
const tabs = ["en_proceso", "finalizada", undefined] as const;
const jobsApi = createJobsApi();
const invalidFilters = "Revisa los filtros indicados.";

type Row = Omit<JobSummary, "id"> & { id: string; registerSearch: string };
const columns: RecordTableColumns<Row> = [
  { id: "jobCode", label: "Código", render: row => <Link
    className={`${registerLinkStyle} min-w-11 whitespace-nowrap`} to={`/jobs/${row.id}`} state={{ registerSearch: row.registerSearch }}>
    {row.jobCode}
  </Link> },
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

function registerError(error: unknown) {
  return {
    feedback: jobError(error, "query"),
    forbidden: error instanceof AppError && error.status === 403 && error.code !== "REQUEST_ORIGIN_REJECTED",
  };
}

export function JobList({ role, sheets = false }: { role: JobReadRole; sheets?: boolean }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const listPath = sheets ? pathname : "/jobs";
  const listHref = (query: URLSearchParams, page?: number) => registerHref(query, page, listPath);
  const [{ parsed, invalid }] = useState(() => readRegisterQuery(params, role));
  const filters = invalid.size ? undefined : parsed.value;
  const request = useMemo(() => filters && ((signal: AbortSignal) => jobsApi.listJobs(filters, role, signal)), [filters, role]);
  const { read, pending, retry } = useJobRead(request, registerError);
  const [submitted, setSubmitted] = useState<JobFeedback>();
  const form = useRef<HTMLFormElement>(null);
  const edited = useRef(new Set<string>());
  const resultRegion = useRef<HTMLElement>(null);
  const focusError = submitted ?? (read.state === "error" ? read.feedback : undefined);
  useLayoutEffect(() => {
    if (focusError) form.current!.querySelector<HTMLElement>("input[aria-invalid=true], [data-date-segment][aria-invalid=true]")?.focus();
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
    void navigate(listHref(draft));
  }

  function results() {
    if (pending) return <CollectionFeedback state="loading" message="Cargando obras…" />;
    if (invalidUrl) return <Link className={registerLinkStyle} to={listHref(withoutFilters(params, invalid))}>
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
        {forbidden && <Link className={registerLinkStyle} to={listHref(withoutFilters(params, assignmentFields))}>
          Quitar filtros de asignación
        </Link>}
      </>;
    }
    const { items, total, limit, offset } = read.result;
    if (total === 0) return <CollectionFeedback state="empty" title="Sin resultados"
      message={params.size > Number(params.has("page"))
        ? "No hay obras que coincidan con los filtros." : "No hay obras para mostrar."} />;
    return <>
      {items.length > 0 && (sheets
        ? <ul aria-label="Obras con acceso a hojas de servicio" className="grid min-w-0 gap-2">
          {items.map(item => <li key={item.id} className="min-w-0 rounded-lg border border-separator p-2">
            <Link className={`${registerLinkStyle} max-w-full`} to={`/jobs/${item.id}/sheets`}>
              <span className="min-w-0 break-words">{item.jobCode} · {item.name}</span>
            </Link>
            <p className="px-2 pb-1 text-sm text-muted">{item.status === "en_proceso" ? "En proceso" : "Finalizada"}</p>
          </li>)}
        </ul>
        : <RecordTable label="Registro de obras"
          columns={role === "management" || role === "supervisor" ? supervisedColumns : columns}
          rows={items.map(item => ({ ...item, id: String(item.id), registerSearch: search }))} />)}
      <JobPagination params={params} page={offset / jobPageSize + 1} total={total} limit={limit} pastEnd={!items.length} href={listHref} />
    </>;
  }

  return <div className="mt-5 grid min-w-0 gap-4">
    {!invalidUrl && <nav aria-label="Estado de las obras" className="flex flex-wrap gap-2">
      {tabs.map((status: JobStatus | undefined) => <Link key={status ?? "all"} to={statusHref(params, status, listHref)}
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
        {!invalidUrl && params.size > 0 && <Link className={registerLinkStyle} to={listPath}>Limpiar filtros</Link>}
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
