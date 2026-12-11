import { Button } from "@heroui/react";
import { useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import type { NavigationRole } from "../navigation/role-navigation";
import { AgendaAccountPicker } from "./agenda-account-picker";
import { agendaFields, agendaHref, readAgendaQuery } from "./agenda-query";
import { createJobsApi } from "./job-api";
import { jobError, jobValidationFailure, type JobFeedback } from "./job-errors";
import { JobPagination, registerLinkStyle } from "./job-pagination";
import { jobPageSize, todayDateFilters } from "./job-query";
import { withoutFilters } from "./job-register-query";
import type { ValidationIssues } from "./job-validation";
import { useJobRead } from "./use-job-read";

const api = createJobsApi();
const labels = { from: "Desde", to: "Hasta", accountId: "ID de supervisor o técnico" };
const describeError = (error: unknown) => ({ feedback: jobError(error, "query") });

export function AgendaList({ role }: { role: NavigationRole }) {
  const [params] = useSearchParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const [{ parsed, invalid }] = useState(() => readAgendaQuery(params, role));
  const filters = invalid.size ? undefined : parsed.value;
  const request = useMemo(() => filters && ((signal: AbortSignal) => api.listAgenda(filters, signal)), [filters]);
  const { read, pending, retry } = useJobRead(request, describeError);
  const [accountId, setAccountId] = useState(params.get("accountId") ?? "");
  const [submitted, setSubmitted] = useState<JobFeedback>();
  const form = useRef<HTMLFormElement>(null);
  const region = useRef<HTMLElement>(null);
  const edited = useRef(new Set<string>());
  const feedback = submitted ?? (invalid.size ? jobValidationFailure(parsed.errors ?? {}, "agenda").feedback
    : read.state === "error" ? read.feedback : undefined);
  useLayoutEffect(() => {
    if (feedback) form.current?.querySelector<HTMLElement>("input[aria-invalid=true], [data-date-segment][aria-invalid=true]")?.focus();
  }, [feedback]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = new URLSearchParams(params);
    const errors: ValidationIssues = {};
    for (const name of agendaFields(role)) {
      const input = event.currentTarget.elements.namedItem(name) as HTMLInputElement;
      if (input.validity.badInput) errors[`query.${name}`] = "INVALID_FORMAT";
      if (!edited.current.has(name)) continue;
      if (input.value) draft.set(name, input.value); else draft.delete(name);
    }
    const checked = readAgendaQuery(draft, role);
    if (checked.invalid.size || Object.keys(errors).length) {
      setSubmitted(jobValidationFailure({ ...checked.parsed.errors, ...errors }, "agenda").feedback);
      return;
    }
    draft.delete("page");
    setSubmitted(undefined);
    if (draft.toString() !== params.toString()) void navigate(agendaHref(draft));
  }

  function results() {
    if (invalid.size) return <Link className={registerLinkStyle} to={agendaHref(withoutFilters(params, invalid))}>Quitar filtros inválidos</Link>;
    if (pending || read.state === "loading") return <CollectionFeedback state="loading"
      message={!pending && read.state === "loading" && read.slow ? "Omega está tardando en responder…" : "Cargando agenda…"} />;
    if (read.state === "error") return <CollectionFeedback state="error" message={read.feedback.message}
      onRetry={read.feedback.recovery === "retry" ? () => { region.current!.focus(); retry(); } : undefined} />;
    const { items, total, limit, offset } = read.result;
    if (!total) return <CollectionFeedback state="empty" title="Sin obras"
      message={role === "management" ? "No hay obras para este período." : "No tienes obras asignadas para este período."} />;
    return <>
      <ul className="grid min-w-0 gap-3" aria-label="Obras en agenda">
        {items.map(item => <li key={item.id} className="min-w-0 rounded-xl border border-separator p-3">
          <Link className={`${registerLinkStyle} min-w-11`} to={`/jobs/${item.id}`} state={{ agendaSearch: search }}>{item.jobCode}</Link>
          <h2 className="break-words text-lg font-semibold">{item.name}</h2>
          <p className="break-words">{item.client.name}</p><p className="break-words">{item.location}</p>
          <p>{item.status === "en_proceso" ? "En proceso" : "Finalizada"}</p>
          <p className="flex flex-wrap gap-x-1"><span>Fechas planificadas:</span>
            <time dateTime={item.startDate}>{item.startDate.split("-").reverse().join("-")}</time><span>–</span>
            <time dateTime={item.endDate}>{item.endDate.split("-").reverse().join("-")}</time></p>
        </li>)}
      </ul>
      <JobPagination params={params} page={offset / jobPageSize + 1} total={total} limit={limit} pastEnd={!items.length} href={agendaHref} />
    </>;
  }

  return <div className="mt-5 grid min-w-0 gap-4">
    {!invalid.size && <nav aria-label="Estado de la agenda" className="flex flex-wrap gap-2">
      {(["en_proceso", "finalizada"] as const).map(status => {
        const next = new URLSearchParams(params); next.set("status", status);
        const active = filters?.status === status;
        return <Link key={status} to={agendaHref(next)} className={registerLinkStyle} aria-current={active ? "page" : undefined}
          onClick={active && filters?.offset === 0 ? event => event.preventDefault() : undefined}>{status === "en_proceso" ? "En proceso" : "Finalizadas"}</Link>;
      })}
    </nav>}
    <form ref={form} aria-label="Filtros de agenda" noValidate onSubmit={apply} className="grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-3 @min-[30rem]:grid-cols-2">
        {agendaFields(role).map(name => <LabeledField key={name} name={name} label={labels[name]}
          className="min-w-0 w-full [&_input]:min-w-0 [&_input]:w-full" type={name === "accountId" ? "text" : "date"}
          inputMode={name === "accountId" ? "numeric" : undefined}
          {...(name === "accountId" ? { value: accountId } : { defaultValue: params.get(name) ?? "" })}
          onChange={value => { edited.current.add(name); if (name === "accountId") setAccountId(value); }} error={feedback?.fields[`query.${name}`]} />)}
      </div>
      {role === "management" && <AgendaAccountPicker value={accountId} onChange={value => {
        setAccountId(value); edited.current.add("accountId");
      }} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11">Aplicar filtros</Button>
        {!invalid.size && <Button variant="secondary" className="min-h-11" onPress={() => {
          const next = new URLSearchParams(params);
          for (const [key, value] of Object.entries(todayDateFilters())) next.set(key, value);
          if (agendaHref(next) !== agendaHref(params, (filters?.offset ?? 0) / jobPageSize + 1)) void navigate(agendaHref(next));
        }}>Hoy</Button>}
        {params.size > 0 && <Link className={registerLinkStyle} to="/agenda">Limpiar filtros</Link>}
      </div>
    </form>
    {(submitted || invalid.size > 0) && <CollectionFeedback state="error" message={feedback?.message ?? "Revisa los filtros indicados."} />}
    <section ref={region} tabIndex={-1} aria-label="Resultados de agenda" className="grid min-w-0 gap-4">{results()}</section>
  </div>;
}
