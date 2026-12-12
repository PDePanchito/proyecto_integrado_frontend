import { Alert, Button } from "@heroui/react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { ConfirmAction } from "../../components/confirm-action";
import { AppError } from "../../lib/http/errors";
import { useJobRead } from "../jobs/use-job-read";
import { useSheetWrite } from "../sheets/use-sheet-write";
import { createJobCostsApi, JobCloseConditions, type JobCosts } from "./job-costs-api";

const api = createJobCostsApi();
const dateFormat = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short", hourCycle: "h23",
});

function formatDecimal(value: string) {
  const [whole, fraction] = value.split(".");
  const decimals = fraction.replace(/0+$/, "");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (decimals ? `,${decimals}` : "");
}

function money(amount: string | null) {
  return amount === null ? "No disponible" : `${formatDecimal(amount)} CLP`;
}

function Cost({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0">
    <dt className="text-sm text-muted">{label}</dt>
    <dd className="break-words">{children}</dd>
  </div>;
}

function CurrentCosts({ costs }: { costs: JobCosts }) {
  const { materials, labor, budget, collected, estimatedMargin, realCost } = costs;
  return <div className="grid gap-2">
    <h3 className="font-semibold">Costos actuales</h3>
    <dl className="grid min-w-0 gap-3 @min-[30rem]:grid-cols-2">
      <Cost label="Materiales">{money(materials.amount)}</Cost>
      <Cost label="Mano de obra">{money(labor.amount)}</Cost>
      <Cost label="Horas aprobadas">{labor.hours === null ? "No disponible" : formatDecimal(labor.hours)}</Cost>
      <Cost label="Costo real">{realCost.partial ? "Parcial" : money(realCost.amount)}</Cost>
      {realCost.partial && <Cost label="Subtotal conocido">{money(realCost.knownAmount)}</Cost>}
      <Cost label="Presupuesto aprobado">{money(budget.amount)}</Cost>
      <Cost label="Margen estimado">{money(estimatedMargin.amount)}</Cost>
      <Cost label="Monto cobrado">{money(collected.amount)}</Cost>
    </dl>
    {labor.status === "unavailable" && <p className="text-sm text-muted">
      {labor.reason === "LABOR_RATE_NOT_CONFIGURED"
        ? "Falta una tarifa aplicable a las horas aprobadas."
        : "La fuente de mano de obra aún no está integrada."}
    </p>}
  </div>;
}

function RecordedClosure({ closure }: { closure: JobCosts["closure"] }) {
  if (!closure) return <p className="text-sm text-muted">Sin registro de costos al cierre.</p>;
  const { closedAt, closedBy, snapshot } = closure;
  return <div className="grid gap-2 border-t border-default pt-4">
    <h3 className="font-semibold">Costos registrados al cierre</h3>
    <p className="text-sm text-muted">
      Cierre registrado el <time dateTime={closedAt}>{dateFormat.format(new Date(closedAt))}</time> por {closedBy.displayName}.
    </p>
    <dl className="grid min-w-0 gap-3 @min-[30rem]:grid-cols-2">
      <Cost label="Materiales">{money(snapshot.materials.amount)}</Cost>
      <Cost label="Mano de obra">{money(snapshot.labor.amount)}</Cost>
      <Cost label="Costo real">{money(snapshot.realCost)}</Cost>
      <Cost label="Presupuesto aprobado">{money(snapshot.budget.amount)}</Cost>
    </dl>
  </div>;
}

function describeReadError(error: unknown) {
  const appError = error instanceof AppError ? error : undefined;
  return {
    message: appError?.message ?? "No pudimos cargar los costos de la obra.",
    canRetry: ![401, 403, 404].includes(appError?.status ?? 0),
  };
}

type CloseNotice =
  | { kind: "success" | "error"; message: string }
  | { kind: "conditions"; message: string; reasons: string[] };

export function JobCostsPanel({ jobId, onRefreshJob }: { jobId: number; onRefreshJob: () => void }) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus(); }, []);
  const request = useMemo(() => (signal: AbortSignal) => api.get(jobId, signal), [jobId]);
  const { read, retry } = useJobRead(request, describeReadError);
  const { run, busy, disabled } = useSheetWrite();
  const [notice, setNotice] = useState<CloseNotice>();

  function refresh() {
    retry();
    onRefreshJob();
  }

  function verifyClosure() {
    setNotice({ kind: "error", message: "No se pudo confirmar el resultado del cierre. Revisa el estado actualizado antes de volver a intentarlo." });
    refresh();
  }

  function close() {
    if (disabled || read.state !== "ready" || read.result.status !== "en_proceso") return;
    setNotice(undefined);
    void run(signal => api.close(jobId, signal), () => {
      setNotice({ kind: "success", message: "La obra quedó finalizada." });
      refresh();
    }, error => {
      if (error instanceof JobCloseConditions) {
        setNotice({ kind: "conditions", message: error.message, reasons: error.reasons });
      } else if (error instanceof AppError && error.code === "JOB_ALREADY_CLOSED") {
        setNotice({ kind: "success", message: error.message });
        refresh();
      } else if (error instanceof AppError && error.status !== undefined && error.status < 500) {
        setNotice({ kind: "error", message: error.message });
      } else {
        verifyClosure();
      }
    }, verifyClosure);
  }

  return <section aria-labelledby={headingId} className="grid min-w-0 gap-4 rounded-xl border border-default p-4">
    <h2 ref={heading} id={headingId} tabIndex={-1} className="text-lg font-semibold">Costos de la obra</h2>
    {notice && <Alert status={notice.kind === "success" ? "success" : "danger"} role={notice.kind === "success" ? "status" : "alert"}>
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Description>{notice.message}</Alert.Description>
        {notice.kind === "conditions" && notice.reasons.length > 0 && <ul className="list-disc pl-5 text-sm">
          {notice.reasons.map(reason => <li key={reason}>{reason}</li>)}
        </ul>}
      </Alert.Content>
    </Alert>}
    {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando los costos de la obra…" />}
    {read.state === "error" && <CollectionFeedback state="error" message={read.message} onRetry={read.canRetry ? retry : undefined} />}
    {read.state === "ready" && <>
      <CurrentCosts costs={read.result} />
      {read.result.status === "finalizada" && <RecordedClosure closure={read.result.closure} />}
      {busy ? <CollectionFeedback state="loading" message="Cerrando la obra…" /> : <div className="flex flex-wrap gap-3">
        <Button variant="secondary" className="min-h-11" onPress={() => { heading.current?.focus(); retry(); }}>Actualizar costos</Button>
        {read.result.status === "en_proceso" && !disabled && notice?.kind !== "success" && <ConfirmAction
          trigger="Cerrar obra" title="Cerrar la obra" confirmLabel="Confirmar cierre"
          description="Si se cumplen las condiciones de cierre, la obra quedará finalizada y se registrarán sus costos. El cierre es definitivo."
          onConfirm={close}
        />}
      </div>}
    </>}
  </section>;
}
