import { Button, Chip, Form } from "@heroui/react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { RecordTable } from "../../components/record-table";
import type { RecordTableColumns } from "../../components/record-table.types";
import { AppError } from "../../lib/http/errors";
import type { JobStatus, JobSummary } from "../jobs/job";
import { createJobsApi } from "../jobs/job-api";
import { jobError } from "../jobs/job-errors";
import { registerLinkStyle } from "../jobs/job-pagination";
import { jobPageSize } from "../jobs/job-query";
import { validateSearch } from "../jobs/job-validation";
import { useJobRead } from "../jobs/use-job-read";
import type { NavigationRole } from "../navigation/role-navigation";
import { createJobCostsApi, type CostReportFormat, type JobCosts } from "./job-costs-api";

const jobsApi = createJobsApi();
const costsApi = createJobCostsApi();

const dateFormat = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago",
  dateStyle: "short",
  timeStyle: "short",
  hourCycle: "h23",
});

type QueryState = { status?: JobStatus; q?: string; page: number };
type JobRow = Omit<JobSummary<"management">, "id"> & { id: string; raw: JobSummary<"management"> };

const statusTabs: Array<{ label: string; value: JobStatus | undefined }> = [
  { label: "Todas", value: undefined },
  { label: "En proceso", value: "en_proceso" },
  { label: "Finalizadas", value: "finalizada" },
];

/** Formats a server decimal string with Chilean thousands grouping without floating-point coercion. */
export function formatDecimal(value: string): string {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = unsigned.split(".");
  const decimals = fraction.replace(/0+$/, "");
  const formatted = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (decimals ? `,${decimals}` : "");
  return negative ? `-${formatted}` : formatted;
}

/** Formats an optional monetary string from D12 or displays "No disponible" when absent. */
export function formatClp(amount: string | null): string {
  if (amount === null) return "No disponible";
  const negative = amount.startsWith("-");
  const formatted = formatDecimal(negative ? amount.slice(1) : amount);
  return `${negative ? "-" : ""}$${formatted} CLP`;
}

function formatCivilDate(date: string): string {
  return date.split("-").reverse().join("-");
}

function describeListError(error: unknown) {
  const feedback = jobError(error, "query");
  return {
    message: feedback.message,
    canRetry: feedback.recovery === "retry",
  };
}

function describeCostsError(error: unknown) {
  const appError = error instanceof AppError ? error : undefined;
  return {
    message: appError?.message ?? "No pudimos cargar el resumen financiero de la obra.",
    canRetry: ![400, 401, 403, 404].includes(appError?.status ?? 0),
  };
}

function MetricCard({ title, value, detail }: { title: string; value: string; detail: string }) {
  return (
    <article className="min-w-0 space-y-1 rounded-xl border border-default bg-surface p-4">
      <h4 className="text-sm text-muted">{title}</h4>
      <p className="break-words text-xl font-semibold">{value}</p>
      <p className="break-words text-xs text-muted">{detail}</p>
    </article>
  );
}

function ClosureDetails({ closure }: { closure: JobCosts["closure"] }) {
  if (!closure) {
    return <p className="text-sm text-muted">Cierre financiero: obra sin cierre registrado en D12.</p>;
  }
  const { closedAt, closedBy, snapshot } = closure;
  return (
    <div className="space-y-3 border-t border-default pt-4">
      <h4 className="font-semibold">Costos registrados al cierre</h4>
      <p className="text-sm text-muted">
        Cerrada el <time dateTime={closedAt}>{dateFormat.format(new Date(closedAt))}</time> por {closedBy.displayName}.
      </p>
      <dl className="grid min-w-0 gap-3 @min-[30rem]:grid-cols-2 @min-[48rem]:grid-cols-3">
        <div className="min-w-0">
          <dt className="text-sm text-muted">Materiales al cierre</dt>
          <dd className="font-semibold">{formatClp(snapshot.materials.amount)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-muted">Mano de obra al cierre</dt>
          <dd className="font-semibold">{formatClp(snapshot.labor.amount)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-muted">Costo real al cierre</dt>
          <dd className="font-semibold">{formatClp(snapshot.realCost)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-muted">Presupuesto al cierre</dt>
          <dd className="font-semibold">{formatClp(snapshot.budget.amount)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-muted">Hojas al cierre (D6)</dt>
          <dd className="text-sm">
            {snapshot.sheetFacts.approvedSignedCount} aprobadas firmadas · {snapshot.sheetFacts.pendingCount} pendientes · {snapshot.sheetFacts.observedCount} observadas
          </dd>
        </div>
      </dl>
    </div>
  );
}

function saveDownloadedBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
}

function SelectedJobCosts({
  job,
  allowed,
}: {
  job: JobSummary<"management">;
  allowed: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const exportAbortRef = useRef<AbortController | null>(null);
  const [exportingFormat, setExportingFormat] = useState<CostReportFormat | null>(null);
  const [exportError, setExportError] = useState<string>();
  const request = useMemo(
    () => (allowed ? (signal: AbortSignal) => costsApi.get(job.id, signal) : undefined),
    [allowed, job.id],
  );
  const { read, retry } = useJobRead(request, describeCostsError, true);

  useEffect(() => {
    headingRef.current?.focus();
    setExportingFormat(null);
    setExportError(undefined);
    return () => {
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    };
  }, [job.id]);

  async function handleExport(format: CostReportFormat) {
    if (!allowed || read.state !== "ready" || exportingFormat !== null) return;
    exportAbortRef.current?.abort();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportingFormat(format);
    setExportError(undefined);
    try {
      const { blob, filename } = await costsApi.exportReport(job.id, format, controller.signal);
      if (controller.signal.aborted) return;
      saveDownloadedBlob(blob, filename);
    } catch (error) {
      if (controller.signal.aborted) return;
      setExportError(
        error instanceof AppError
          ? error.message
          : format === "xlsx"
            ? "No se pudo exportar el reporte en Excel."
            : "No se pudo exportar el reporte en PDF.",
      );
    } finally {
      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
        setExportingFormat(null);
      }
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-xl border border-separator p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 id={headingId} ref={headingRef} tabIndex={-1} className="text-lg font-semibold focus-visible:outline-2 focus-visible:outline-focus">
            Resumen financiero · {job.jobCode} · {job.name}
          </h3>
          <p className="break-words text-sm text-muted">
            Cliente: {job.client.name} · Supervisor: {job.supervisor.displayName} · Estado:{" "}
            {job.status === "finalizada" ? "Finalizada" : "En proceso"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link className={registerLinkStyle} to={`/jobs/${job.id}`}>
            Ver detalle de la obra
          </Link>
          <Link className={registerLinkStyle} to={`/jobs/${job.id}/sheets`}>
            Ver hojas y evidencias
          </Link>
          <Button variant="secondary" size="sm" className="min-h-11" onPress={retry}>
            Actualizar costos
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11"
            isDisabled={read.state !== "ready" || exportingFormat !== null}
            onPress={() => void handleExport("xlsx")}
          >
            {exportingFormat === "xlsx" ? "Exportando Excel…" : "Exportar Excel"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="min-h-11"
            isDisabled={read.state !== "ready" || exportingFormat !== null}
            onPress={() => void handleExport("pdf")}
          >
            {exportingFormat === "pdf" ? "Exportando PDF…" : "Exportar PDF"}
          </Button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="text-sm text-danger">
          {exportError}
        </p>
      )}

      {read.state === "loading" && (
        <CollectionFeedback
          state="loading"
          message={read.slow ? "Omega está tardando en responder…" : `Consultando costos reales de ${job.jobCode}…`}
        />
      )}

      {read.state === "error" && (
        <CollectionFeedback state="error" message={read.message} onRetry={read.canRetry ? retry : undefined} />
      )}

      {read.state === "ready" && (
        <div className="space-y-4">
          <div className="grid min-w-0 gap-3 @min-[30rem]:grid-cols-2 @min-[48rem]:grid-cols-3">
            <MetricCard
              title="Presupuesto aprobado"
              value={read.result.budget.status === "available" ? formatClp(read.result.budget.amount) : "No disponible"}
              detail={
                read.result.budget.status === "available"
                  ? `Presupuesto ${read.result.budget.budgetKey} · ID de versión ${read.result.budget.versionKey}`
                  : "Sin presupuesto aprobado disponible para esta obra."
              }
            />
            <MetricCard
              title="Costo real"
              value={read.result.realCost.partial ? "Costo parcial" : formatClp(read.result.realCost.amount)}
              detail={
                read.result.realCost.partial
                  ? `Subtotal conocido: ${formatClp(read.result.realCost.knownAmount)}`
                  : "Materiales + mano de obra aprobada."
              }
            />
            <MetricCard
              title="Margen estimado"
              value={
                read.result.estimatedMargin.status === "available"
                  ? formatClp(read.result.estimatedMargin.amount)
                  : "No disponible"
              }
              detail={
                read.result.estimatedMargin.status === "available"
                  ? "Margen reportado por D12."
                  : "Requiere presupuesto aprobado y costo real completo para esta obra."
              }
            />
            <MetricCard
              title="Cobros / Saldo"
              value={read.result.collected.status === "available" ? formatClp(read.result.collected.amount) : "No disponible"}
              detail={
                read.result.collected.status === "available"
                  ? "Monto cobrado reportado para la obra (saldo pendiente no calculado)."
                  : "Sin cobros disponibles para esta obra; no se calcula desde presupuesto."
              }
            />
            <MetricCard
              title="Materiales"
              value={formatClp(read.result.materials.amount)}
              detail={
                read.result.materials.movementCount === 1
                  ? "1 movimiento registrado en inventario."
                  : `${read.result.materials.movementCount} movimientos registrados en inventario.`
              }
            />
            <MetricCard
              title="Mano de obra"
              value={read.result.labor.status === "available" ? formatClp(read.result.labor.amount) : "No disponible"}
              detail={
                read.result.labor.status === "available"
                  ? `${formatDecimal(read.result.labor.hours)} h aprobadas.`
                  : read.result.labor.reason === "LABOR_RATE_NOT_CONFIGURED"
                    ? "Falta tarifa aplicable a las horas aprobadas."
                    : "Fuente de mano de obra aún no integrada."
              }
            />
          </div>
          <ClosureDetails closure={read.result.closure} />
        </div>
      )}
    </section>
  );
}

/** Management dashboard listing paginated jobs and querying D12 costs only for the selected job. */
export function ManagementSummary({ role }: { role: NavigationRole }) {
  if (role !== "management") {
    return (
      <p role="alert" className="mt-4">
        Tu perfil no tiene permiso para consultar el resumen financiero de Gerencia.
      </p>
    );
  }
  return <AuthorizedManagementSummary />;
}

function AuthorizedManagementSummary() {
  const [query, setQuery] = useState<QueryState>({ page: 1 });
  const [searchInput, setSearchInput] = useState("");
  const [searchError, setSearchError] = useState<string>();
  const [selectedJob, setSelectedJob] = useState<JobSummary<"management">>();

  const listRequest = useMemo(
    () =>
      (signal: AbortSignal) =>
        jobsApi.listJobs(
          {
            status: query.status,
            q: query.q,
            limit: jobPageSize,
            offset: (query.page - 1) * jobPageSize,
          },
          "management",
          signal,
        ),
    [query],
  );
  const { read: listRead, retry: retryList } = useJobRead(listRequest, describeListError);

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setSearchError(undefined);
      setQuery(current => ({ ...current, q: undefined, page: 1 }));
      return;
    }
    const checked = validateSearch(trimmed);
    if (checked.errors) {
      setSearchError(
        checked.errors["query.q"] === "OUT_OF_RANGE"
          ? "La búsqueda debe tener como máximo 100 caracteres."
          : "Revisa el texto de búsqueda.",
      );
      return;
    }
    setSearchError(undefined);
    setQuery(current => ({ ...current, q: checked.value, page: 1 }));
  }

  const columns: RecordTableColumns<JobRow> = [
    {
      id: "jobCode",
      label: "Código",
      render: row => (
        <Link className={`${registerLinkStyle} min-w-11 whitespace-nowrap`} to={`/jobs/${row.id}`}>
          {row.jobCode}
        </Link>
      ),
    },
    { id: "name", label: "Obra", cellClassName: "min-w-32", render: row => row.name },
    {
      id: "costs",
      label: "Resumen",
      render: row => {
        const isSelected = selectedJob?.id === row.raw.id;
        return (
          <Button
            size="sm"
            variant={isSelected ? "primary" : "secondary"}
            className="min-h-11 whitespace-nowrap"
            aria-pressed={isSelected}
            onPress={() => setSelectedJob(row.raw)}
          >
            {isSelected ? "Seleccionada" : "Ver costos"}
          </Button>
        );
      },
    },
    {
      id: "status",
      label: "Estado",
      render: row => (
        <Chip size="sm" variant="soft" color={row.status === "finalizada" ? "success" : "accent"}>
          {row.status === "finalizada" ? "Finalizada" : "En proceso"}
        </Chip>
      ),
    },
    { id: "client", label: "Cliente", cellClassName: "min-w-28", render: row => row.client.name },
    { id: "supervisor", label: "Supervisor", render: row => row.supervisor.displayName },
    {
      id: "dates",
      label: "Fechas",
      render: row => (
        <span className="whitespace-nowrap">
          {formatCivilDate(row.startDate)} – {formatCivilDate(row.endDate)}
        </span>
      ),
    },
  ];

  const list = listRead.state === "ready" ? listRead.result : undefined;
  const totalPages = list ? Math.max(1, Math.ceil(list.total / list.limit)) : 1;
  const rows: JobRow[] = list ? list.items.map(item => ({ ...item, id: String(item.id), raw: item })) : [];

  return (
    <div className="mt-5 grid min-w-0 gap-5">
      <p className="text-sm text-muted">
        Consulta de solo lectura por obra seleccionada (sin agregación global entre obras). La disponibilidad de presupuesto, margen y cobros refleja los datos registrados para cada obra.
      </p>

      {selectedJob ? (
        <SelectedJobCosts job={selectedJob} allowed />
      ) : (
        <section aria-label="Resumen financiero de la obra seleccionada" className="rounded-xl border border-separator p-4">
          <CollectionFeedback
            state="empty"
            title="Sin obra seleccionada"
            message="Elige una obra del listado para consultar sus costos reales desde D12 y abrir su detalle o sus hojas de servicio."
          />
        </section>
      )}

      <section aria-label="Obras para resumen de Gerencia" className="grid min-w-0 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar obras por estado">
            {statusTabs.map(tab => {
              const active = query.status === tab.value;
              return (
                <Button
                  key={tab.label}
                  size="sm"
                  variant={active ? "primary" : "secondary"}
                  className="min-h-11"
                  aria-pressed={active}
                  onPress={() => setQuery(current => ({ ...current, status: tab.value, page: 1 }))}
                >
                  {tab.label}
                </Button>
              );
            })}
          </div>
          <Button variant="ghost" size="sm" className="min-h-11" onPress={retryList}>
            Actualizar listado
          </Button>
        </div>

        <Form onSubmit={applySearch} className="grid gap-3 rounded-xl border border-separator p-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <LabeledField
            name="q"
            label="Buscar obra por código, nombre o cliente"
            value={searchInput}
            error={searchError}
            onChange={value => {
              setSearchInput(value);
              setSearchError(undefined);
            }}
            autoComplete="off"
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" className="min-h-11">
              Buscar
            </Button>
            {(query.q || searchInput) && (
              <Button
                variant="ghost"
                className="min-h-11"
                onPress={() => {
                  setSearchInput("");
                  setSearchError(undefined);
                  setQuery(current => ({ ...current, q: undefined, page: 1 }));
                }}
              >
                Limpiar
              </Button>
            )}
          </div>
        </Form>

        {listRead.state === "loading" && (
          <CollectionFeedback
            state="loading"
            message={listRead.slow ? "Omega está tardando en responder…" : "Cargando obras del resumen…"}
          />
        )}

        {listRead.state === "error" && (
          <CollectionFeedback
            state="error"
            message={listRead.message}
            onRetry={listRead.canRetry ? retryList : undefined}
          />
        )}

        {listRead.state === "ready" && (
          rows.length === 0 ? (
            <CollectionFeedback
              state="empty"
              title="Sin obras para mostrar"
              message={query.q || query.status ? "No hay obras que coincidan con los filtros." : "No hay obras registradas."}
            />
          ) : (
            <>
              <RecordTable label="Obras en resumen de gestión" columns={columns} rows={rows} />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p role="status" className="text-sm text-muted">
                  Página {query.page} de {totalPages} · {list!.total} {list!.total === 1 ? "obra" : "obras"}
                </p>
                {totalPages > 1 && (
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="min-h-11"
                      isDisabled={query.page <= 1}
                      onPress={() => setQuery(current => ({ ...current, page: current.page - 1 }))}
                    >
                      Anterior
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      className="min-h-11"
                      isDisabled={query.page >= totalPages}
                      onPress={() => setQuery(current => ({ ...current, page: current.page + 1 }))}
                    >
                      Siguiente
                    </Button>
                  </div>
                )}
              </div>
            </>
          )
        )}
      </section>
    </div>
  );
}
