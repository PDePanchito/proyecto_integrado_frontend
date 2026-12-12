import { Button } from "@heroui/react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { CollectionFeedback } from "../../components/collection-feedback";
import { LabeledField } from "../../components/labeled-field";
import { RecordTable } from "../../components/record-table";
import type { RecordTableColumns } from "../../components/record-table.types";
import { AppError } from "../../lib/http/errors";
import { useJobRead } from "../jobs/use-job-read";
import { useSheetWrite } from "../sheets/use-sheet-write";
import { createLaborRatesApi, laborRateErrors, laborRatesPageSize, type LaborRate, type LaborRateInput } from "./labor-rates-api";

const api = createLaborRatesApi();
const emptyDraft: LaborRateInput = { hourlyRate: "", reason: "" };
const unknownOutcome = "No pudimos confirmar el registro. Revisa el historial actualizado antes de volver a guardar.";
const dates = new Intl.DateTimeFormat("es-CL", {
  dateStyle: "short", timeStyle: "medium", timeZone: "America/Santiago",
});

function describeError(error: unknown) {
  return error instanceof AppError ? { message: error.message, status: error.status, code: error.code }
    : { message: "No se pudieron consultar las tarifas de mano de obra." };
}

function formatRate(value: string) {
  const [integer, fraction] = value.split(".");
  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${fraction} CLP`;
}

type RateRow = Omit<LaborRate, "id"> & { id: string };
const columns: RecordTableColumns<RateRow> = [
  { id: "hourlyRate", label: "Tarifa por hora", render: rate => <span className="whitespace-nowrap">{formatRate(rate.hourlyRate)}</span> },
  { id: "effectiveFrom", label: "Vigencia desde (hora de Chile)", render: rate =>
    <time dateTime={rate.effectiveFrom} title={rate.effectiveFrom} className="whitespace-nowrap">{dates.format(new Date(rate.effectiveFrom))}</time> },
  { id: "reason", label: "Motivo", render: rate => <span className="wrap-break-word">{rate.reason}</span> },
];

export function LaborRatesPanel() {
  const sectionId = useId();
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState(emptyDraft);
  const [fields, setFields] = useState<Partial<LaborRateInput>>({});
  const [failure, setFailure] = useState<string>();
  const [saved, setSaved] = useState<LaborRate>();
  const [reviewRequired, setReviewRequired] = useState(false);
  const request = useMemo(() => open ? (signal: AbortSignal) => api.list(offset, signal) : undefined, [open, offset]);
  const { read, pending, retry } = useJobRead(request, describeError);
  const write = useSheetWrite();
  const blocked = write.disabled || pending || read.state !== "ready" || reviewRequired;

  function refreshHistory() {
    setOffset(0);
    retry();
  }

  function uncertain() {
    setReviewRequired(true);
    setFailure(unknownOutcome);
    refreshHistory();
  }

  function update(field: keyof LaborRateInput, value: string) {
    setDraft(previous => ({ ...previous, [field]: value }));
    setFields(previous => ({ ...previous, [field]: undefined }));
    setFailure(undefined);
    setSaved(undefined);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    setSaved(undefined);
    setFailure(undefined);
    const errors = laborRateErrors(draft);
    setFields(errors);
    const firstError = errors.hourlyRate ? "hourlyRate" : errors.reason ? "reason" : undefined;
    if (firstError) {
      (event.currentTarget.elements.namedItem(firstError) as HTMLInputElement | null)?.focus();
      return;
    }
    void write.run(signal => api.create(draft, signal), rate => {
      setSaved(rate);
      setDraft(emptyDraft);
      refreshHistory();
    }, error => {
      const feedback = describeError(error);
      if (feedback.status === undefined || feedback.status >= 500) {
        uncertain();
      } else {
        setFailure(feedback.message);
        if (feedback.code === "LABOR_RATE_EFFECTIVE_FROM_CONFLICT") refreshHistory();
      }
    }, uncertain);
  }

  return <div className="mt-5 grid min-w-0 justify-items-start gap-3">
    <Button variant="secondary" className="min-h-11" aria-expanded={open} aria-controls={open ? sectionId : undefined}
      isDisabled={write.busy} onPress={() => setOpen(value => !value)}>
      {open ? "Ocultar tarifas de mano de obra" : "Tarifas de mano de obra"}
    </Button>
    {open && <section id={sectionId} aria-labelledby={headingId} className="grid w-full min-w-0 gap-4 rounded-2xl border border-separator bg-surface p-4">
      <div className="grid gap-1">
        <h2 id={headingId} className="text-lg font-semibold">Tarifa global de mano de obra</h2>
        <p className="text-sm text-muted">Aplica a todas las obras. Las hojas de servicio usan la tarifa vigente al momento de su aprobación.</p>
        <p className="text-sm text-muted">La nueva tarifa entra en vigencia al registrarla y se aplica sin retroactividad.</p>
      </div>
      <form aria-label="Registrar tarifa global" className="grid max-w-xl gap-3" noValidate onSubmit={submit}>
        <LabeledField name="hourlyRate" label="Tarifa por hora (CLP)" inputMode="decimal" hint="Usa punto para separar los decimales."
          value={draft.hourlyRate} error={fields.hourlyRate} onChange={value => update("hourlyRate", value)}
          isRequired validationBehavior="aria" isReadOnly={write.busy || reviewRequired} />
        <LabeledField name="reason" label="Motivo" value={draft.reason} error={fields.reason}
          onChange={value => update("reason", value)} isRequired validationBehavior="aria" isReadOnly={write.busy || reviewRequired} />
        <Button type="submit" isDisabled={blocked} className="min-h-11 justify-self-start">
          {write.busy ? "Registrando tarifa…" : "Registrar tarifa"}
        </Button>
      </form>
      {saved && <p role="status">Tarifa de {formatRate(saved.hourlyRate)} por hora registrada.</p>}
      {failure && <CollectionFeedback state="error" message={failure} />}
      <h3 className="font-semibold">Historial de tarifas</h3>
      {read.state === "loading" && <CollectionFeedback state="loading" message="Cargando tarifas…" />}
      {read.state === "error" && <CollectionFeedback state="error" message={read.message}
        onRetry={read.status === 401 || read.status === 403 ? undefined : retry} />}
      {read.state === "ready" && (read.result.total === 0
        ? <CollectionFeedback state="empty" title="Sin tarifas registradas" message="Registra la primera tarifa antes de aprobar hojas de servicio." />
        : <>
          <RecordTable label="Historial de tarifas" columns={columns} rows={read.result.items.map(rate => ({ ...rate, id: String(rate.id) }))} />
          {read.result.total > laborRatesPageSize && <nav aria-label="Páginas del historial de tarifas" className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" className="min-h-11" isDisabled={write.busy || offset === 0}
              onPress={() => setOffset(offset - laborRatesPageSize)}>Anterior</Button>
            <span>Página {1 + offset / laborRatesPageSize} de {Math.ceil(read.result.total / laborRatesPageSize)}</span>
            <Button variant="secondary" className="min-h-11" isDisabled={write.busy || offset + laborRatesPageSize >= read.result.total}
              onPress={() => setOffset(offset + laborRatesPageSize)}>Siguiente</Button>
          </nav>}
        </>)}
      {reviewRequired && read.state === "ready" && <div className="flex flex-wrap gap-2">
        <Button variant="secondary" className="min-h-11" onPress={() => {
          setReviewRequired(false);
          setFailure(undefined);
        }}>La tarifa no aparece en el historial</Button>
        <Button variant="secondary" className="min-h-11" onPress={() => {
          setDraft(emptyDraft);
          setReviewRequired(false);
          setFailure(undefined);
        }}>Descartar borrador</Button>
      </div>}
    </section>}
  </div>;
}
