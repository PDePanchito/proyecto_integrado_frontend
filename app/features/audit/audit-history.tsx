import { Button, Chip, Description, Label, ListBox, Pagination, Select, Spinner } from "@heroui/react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { RecordTable } from "../../components/record-table";
import type { RecordTableColumns } from "../../components/record-table.types";
import {
  auditErrorView, auditPageSize, listAuditAccounts, listAuditEvents,
  type AuditAccount, type AuditErrorView, type AuditEvent, type AuditFilterQuery, type AuditPage,
} from "./audit-api";
import {
  accountLockFilter, actionsFor, anyValue, auditModules, emptyFilters, entitiesFor, filterQuery, movementTypes, updateFilters,
  type AuditFilters, type FilterErrors,
} from "./audit-filters";
import {
  actionLabels, actorName, describeEvent, entityLabels, formatOccurredAt, labelOf, moduleLabels, movementTypeLabels,
  type EventDescription,
} from "./audit-labels";

type Option = { id: string; label: string };
type Row = { id: string; event: AuditEvent; view: EventDescription };
type Search = { query: AuditFilterQuery; page: number };
type Results =
  | { state: "loading"; previous?: AuditPage<AuditEvent> }
  | { state: "ready"; page: AuditPage<AuditEvent> }
  | { state: "error"; error: AuditErrorView };
type Accounts = { state: "loading" | "error" } | { state: "ready"; items: AuditAccount[] };

const numbers = new Intl.NumberFormat("es-CL");
const fieldOrder = ["from", "to", "recordId"] as const;

function options(all: string, labels: Readonly<Record<string, string>>, ids: readonly string[]): Option[] {
  return [{ id: anyValue, label: all }, ...ids.map(id => ({ id, label: labelOf(labels, id) ?? id }))];
}

function pageList(page: number, total: number): (number | "gap")[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages: (number | "gap")[] = [1];
  if (page > 3) pages.push("gap");
  for (let item = Math.max(2, page - 1); item <= Math.min(total - 1, page + 1); item++) pages.push(item);
  if (page < total - 2) pages.push("gap");
  pages.push(total);
  return pages;
}

// The shared table and the page layout let text break after any letter, which splits words in these narrow columns.
const words = "wrap-break-word";

const columns: RecordTableColumns<Row> = [
  {
    id: "occurredAt", label: "Fecha", render: ({ event }) => {
      const { date, time } = formatOccurredAt(event.occurredAt);
      return <time dateTime={event.occurredAt} className="grid whitespace-nowrap">
        <span>{date}</span><span className="text-sm text-muted">{time}</span>
      </time>;
    },
  },
  {
    id: "actor", label: "Responsable", render: ({ event }) => event.actor.kind === "system"
      ? <span className={`grid justify-items-start gap-1 ${words}`}>
        <Chip color="accent" variant="soft" size="sm">Sistema</Chip>
        <span className="text-xs text-muted">Proceso automático</span>
      </span>
      : <span className={words}>{actorName(event.actor)}</span>,
  },
  {
    id: "operation", label: "Operación", render: ({ event, view }) => <span className={`grid justify-items-start gap-1 ${words}`}>
      <span className="font-medium">{view.operation}</span>
      {view.variant && <span className="text-sm">{view.variant}</span>}
      <span className="text-xs text-muted">{labelOf(moduleLabels, event.module) ?? "Otro módulo"}</span>
      {view.failure && <Chip color="danger" variant="soft" size="sm">{view.failure}</Chip>}
    </span>,
  },
  {
    id: "record", label: "Registro afectado", render: ({ view }) => view.record
      ? <span className={`grid ${words}`}><span className="text-xs text-muted">{view.record.kind}</span><span>{view.record.text}</span></span>
      : <span className={`text-muted ${words}`}>Sin registro asociado</span>,
  },
  {
    id: "details", label: "Detalle", render: ({ view }) => view.details.length
      ? <dl className={`grid gap-1 text-sm ${words}`}>
        {view.details.map(([term, value]) => <div key={term}>
          <dt className="inline font-medium">{term}:</dt>{" "}<dd className="inline text-muted">{value}</dd>
        </div>)}
      </dl>
      : <span className={`text-muted ${words}`}>Sin detalle adicional</span>,
  },
];

function FilterSelect({ label, value, items, onChange, hint }: {
  label: string; value: string; items: readonly Option[]; onChange: (value: string) => void; hint?: string;
}) {
  return (
    <Select fullWidth value={value} onChange={key => onChange(key === null ? anyValue : String(key))}>
      <Label>{label}</Label>
      <Select.Trigger className="min-h-11">
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      {hint && <Description>{hint}</Description>}
      <Select.Popover>
        <ListBox>
          {items.map(item => (
            <ListBox.Item key={item.id} id={item.id} textValue={item.label}>
              {item.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

export function AuditHistory({ lockNotices = false }: { lockNotices?: boolean }) {
  const [draft, setDraft] = useState(() => lockNotices ? { ...emptyFilters, ...accountLockFilter } : emptyFilters);
  const [errors, setErrors] = useState<FilterErrors>({});
  const [search, setSearch] = useState<Search>(() => ({ query: lockNotices ? accountLockFilter : {}, page: 1 }));
  const [results, setResults] = useState<Results>({ state: "loading" });
  const [accounts, setAccounts] = useState<Accounts>({ state: "loading" });
  const resultsId = useId();
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const focusResults = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    listAuditAccounts(controller.signal).then(
      items => { if (!controller.signal.aborted) setAccounts({ state: "ready", items }); },
      () => { if (!controller.signal.aborted) setAccounts({ state: "error" }); },
    );
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    listAuditEvents(search.query, search.page, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setResults({ state: "ready", page });
      if (focusResults.current) resultsHeading.current?.focus();
      focusResults.current = false;
    }, (error: unknown) => {
      if (controller.signal.aborted) return;
      setResults({ state: "error", error: auditErrorView(error) });
      focusResults.current = false;
    });
    return () => controller.abort();
  }, [search]);

  function load(next: Search, moveFocus = false) {
    focusResults.current = moveFocus;
    setResults(current => ({
      state: "loading",
      previous: current.state === "ready" ? current.page : current.state === "loading" ? current.previous : undefined,
    }));
    setSearch(next);
  }

  function change(patch: Partial<AuditFilters>) {
    setDraft(current => updateFilters(current, patch));
    setErrors(current => {
      const next = { ...current };
      for (const key of Object.keys(patch)) delete next[key as keyof FilterErrors];
      if ("entity" in patch) delete next.recordId;
      return next;
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const outcome = filterQuery(draft);
    if (outcome.errors) {
      const issues = outcome.errors;
      setErrors(issues);
      const first = fieldOrder.find(field => issues[field]);
      event.currentTarget.querySelector<HTMLElement>(`input:not([type=hidden])[name="${first}"], [data-date-name="${first}"] [data-date-segment]`)?.focus();
      return;
    }
    setErrors({});
    load({ query: outcome.query, page: 1 });
  }

  function clear() {
    setDraft(emptyFilters);
    setErrors({});
    load({ query: {}, page: 1 });
  }

  const page = results.state === "ready" ? results.page : results.state === "loading" ? results.previous : undefined;
  const rows: Row[] = page?.items.map(event => ({ id: event.id, event, view: describeEvent(event) })) ?? [];
  const totalPages = page ? Math.max(1, Math.ceil(page.total / auditPageSize)) : 1;
  const filtered = Object.keys(search.query).length > 0;
  const goTo = (target: number) => {
    if (target >= 1 && target <= totalPages && target !== search.page) load({ ...search, page: target }, true);
  };
  const status = results.state === "loading" ? "Cargando historial…"
    : page && rows.length
      ? `Mostrando ${numbers.format(page.offset + 1)}–${numbers.format(page.offset + rows.length)} de ${numbers.format(page.total)} ${page.total === 1 ? "operación" : "operaciones"}.`
      : "";
  const accountItems: Option[] = [
    { id: anyValue, label: "Todos los responsables" },
    { id: "system", label: "Sistema (procesos automáticos)" },
    ...(accounts.state === "ready" ? accounts.items.map(account => ({ id: String(account.id), label: account.displayName })) : []),
  ];
  const accountHint = accounts.state === "loading" ? "Cargando responsables…"
    : accounts.state === "error" ? "No pudimos cargar la lista de responsables. Puedes buscar por Sistema o sin responsable." : undefined;

  return (
    <div className="mt-8 grid min-w-0 gap-8">
      <form noValidate aria-label="Filtros del historial" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <LabeledField label="Desde" name="from" type="date" value={draft.from} error={errors.from}
          onChange={value => change({ from: value })} />
        <LabeledField label="Hasta" name="to" type="date" value={draft.to} error={errors.to} hint="Incluye el día completo."
          onChange={value => change({ to: value })} />
        <FilterSelect label="Responsable" value={draft.actor} items={accountItems} hint={accountHint}
          onChange={value => change({ actor: value })} />
        <FilterSelect label="Módulo" value={draft.module} onChange={value => change({ module: value })}
          items={options("Todos los módulos", moduleLabels, auditModules)} />
        <FilterSelect label="Acción" value={draft.action} onChange={value => change({ action: value })}
          items={options("Todas las acciones", actionLabels, actionsFor(draft.module))} />
        {draft.action === "movement.create" &&
          <FilterSelect label="Tipo de movimiento" value={draft.movementType} onChange={value => change({ movementType: value })}
            items={options("Todos los tipos", movementTypeLabels, movementTypes)} />}
        <FilterSelect label="Tipo de registro" value={draft.entity} onChange={value => change({ entity: value })}
          items={options("Todos los registros", entityLabels, entitiesFor(draft.module))} />
        <LabeledField label="N.º de registro" name="recordId" autoComplete="off" value={draft.recordId} error={errors.recordId}
          hint="Por ejemplo, 41 o MOV-403. Elige antes el tipo de registro." onChange={value => change({ recordId: value })} />
        <div className="flex flex-wrap gap-3 sm:col-span-2">
          <Button type="submit" className="min-h-11">Buscar</Button>
          <Button type="button" variant="secondary" className="min-h-11" onPress={clear}>Limpiar filtros</Button>
        </div>
      </form>

      <section aria-labelledby={resultsId} aria-busy={results.state === "loading"} className="grid min-w-0 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id={resultsId} ref={resultsHeading} tabIndex={-1} className="text-xl font-semibold">Operaciones registradas</h2>
          <Button variant="secondary" className="min-h-11" onPress={() => load({ ...search, page: 1 })}>Actualizar</Button>
        </div>
        <p className="text-sm text-muted">
          Fechas y horas en hora de Chile continental. Las operaciones nuevas pueden tardar unos segundos en aparecer;
          usa Actualizar para ver las más recientes. El historial es de solo lectura: sus registros no se pueden editar ni eliminar.
        </p>
        <div role="status" className="flex min-h-6 items-center gap-2">
          {results.state === "loading" && <Spinner size="sm" aria-hidden="true" />}
          {status}
        </div>
        {results.state === "error" && <CollectionFeedback state="error" message={results.error.message}
          onRetry={results.error.retry ? () => load({ ...search }) : undefined} />}
        {rows.length > 0 &&
          <div className={results.state === "loading" ? `min-w-0 opacity-60 ${words}` : `min-w-0 ${words}`}>
            <RecordTable label="Historial de auditoría" columns={columns} rows={rows} />
          </div>}
        {results.state === "ready" && rows.length === 0 && (results.page.total > 0
          ? <CollectionFeedback state="empty" title="Esta página ya no tiene operaciones"
            message="Presiona Buscar para volver a la primera página." />
          : filtered
            ? <CollectionFeedback state="empty" title="Sin resultados para estos filtros"
              message="Prueba con otro rango de fechas o limpia los filtros." />
            : <CollectionFeedback state="empty" title="Aún no hay operaciones registradas"
              message="Cuando se registren operaciones de inventario, clientes, obras, costeo o archivos, aparecerán aquí." />)}
        {page && totalPages > 1 && results.state !== "error" &&
          <Pagination aria-label="Páginas del historial">
            <Pagination.Content className="flex-wrap">
              <Pagination.Item>
                <Pagination.Previous isDisabled={search.page === 1} onPress={() => goTo(search.page - 1)}>
                  <Pagination.PreviousIcon />
                  <span>Anterior</span>
                </Pagination.Previous>
              </Pagination.Item>
              {pageList(search.page, totalPages).map((item, index) => item === "gap"
                ? <Pagination.Item key={`gap-${index}`}><Pagination.Ellipsis /></Pagination.Item>
                : <Pagination.Item key={item}>
                  <Pagination.Link aria-label={`Página ${item}`} isActive={item === search.page} onPress={() => goTo(item)}>
                    {item}
                  </Pagination.Link>
                </Pagination.Item>)}
              <Pagination.Item>
                <Pagination.Next isDisabled={search.page === totalPages} onPress={() => goTo(search.page + 1)}>
                  <span>Siguiente</span>
                  <Pagination.NextIcon />
                </Pagination.Next>
              </Pagination.Item>
            </Pagination.Content>
          </Pagination>}
      </section>
    </div>
  );
}
