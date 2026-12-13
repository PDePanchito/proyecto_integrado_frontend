import { Button, FieldError, Label, ListBox, Select } from "@heroui/react";
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LabeledField } from "../../components/labeled-field";
import { normalizePositiveClp } from "./payment-amount";

export type NewReceivable = { clientId: string; jobId?: string; documentNumber: string; amount: string; dueOn: string };

type Choice = { id: string; label: string };
type ClientChoice = Choice & { jobs?: Choice[] };
export type DocumentSubmissionResult = string | void
  | { status: "uncertain" }
  | { status: "rejected"; message: string; fields?: FieldErrors; resetSelection?: "client" | "job" };
type Props = {
  clients: ClientChoice[];
  payable?: boolean;
  onSubmit: (document: NewReceivable) => DocumentSubmissionResult | Promise<DocumentSubmissionResult>;
  onClientChange?: (clientId: string) => void;
  jobs?: Choice[];
  clientFeedback?: ReactNode;
  jobFeedback?: ReactNode;
  clientPagination?: ReactNode;
  jobPagination?: ReactNode;
  onRetry?: () => Promise<DocumentSubmissionResult>;
  sending?: boolean;
};

const emptyDraft = { documentNumber: "", amount: "", dueOn: "" };
type DraftField = keyof typeof emptyDraft;
type FieldErrors = Partial<Record<DraftField | "clientId" | "jobId", string>>;

function EntrySelect<T extends Choice>({ label, options, selected, onChange, error, required, placeholder, disabled }: {
  label: string; options: T[]; selected?: T; onChange: (value: T) => void;
  error?: string; required?: boolean; placeholder: string; disabled: boolean;
}) {
  const items = selected && !options.some(option => option.id === selected.id) ? [selected, ...options] : options;
  return <Select fullWidth value={selected?.id ?? null} isRequired={required} validationBehavior="aria"
    isInvalid={Boolean(error)} isDisabled={disabled || options.length === 0} placeholder={placeholder}
    onChange={key => {
      const option = options.find(item => item.id === key);
      if (option && option.id !== selected?.id) onChange(option);
    }}>
    <Label>{label}</Label>
    <Select.Trigger className="min-h-11 border border-(--field-border)">
      <Select.Value className="wrap-anywhere" /><Select.Indicator />
    </Select.Trigger>
    {error && <FieldError>{error}</FieldError>}
    <Select.Popover>
      <ListBox items={items}>{option =>
        <ListBox.Item id={option.id} textValue={option.label} className="whitespace-normal wrap-anywhere">
          {option.label}<ListBox.ItemIndicator />
        </ListBox.Item>}
      </ListBox>
    </Select.Popover>
  </Select>;
}

export function DocumentEntry({
  clients, payable = false, onSubmit, onClientChange, jobs: loadedJobs, clientFeedback, jobFeedback,
  clientPagination, jobPagination, onRetry, sending,
}: Props) {
  const party = payable ? "proveedor" : "cliente";
  const document = payable ? "factura" : "documento";
  const [draft, setDraft] = useState(emptyDraft);
  const [selection, setSelection] = useState<{ client?: ClientChoice; job?: Choice }>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [feedback, setFeedback] = useState("");
  const notice = useRef<HTMLParagraphElement>(null);
  const client = clients.find(option => option.id === selection.client?.id) ?? selection.client;
  const jobs = loadedJobs ?? client?.jobs ?? [];
  const uncertain = Boolean(onRetry);
  const locked = Boolean(sending || uncertain);
  const job = jobs.find(option => option.id === selection.job?.id) ?? selection.job;

  useLayoutEffect(() => {
    if (feedback || uncertain) notice.current?.focus();
  }, [feedback, uncertain]);

  function changeClient(value: ClientChoice) {
    setSelection({ client: value });
    setErrors(current => ({ ...current, clientId: undefined, jobId: undefined }));
    setFeedback("");
    onClientChange?.(value.id);
  }

  function changeJob(value?: Choice) {
    setSelection(current => ({ ...current, job: value }));
    setErrors(current => ({ ...current, jobId: undefined }));
    setFeedback("");
  }

  function update(field: DraftField, value: string) {
    setDraft(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: undefined }));
    setFeedback("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    if (onRetry) {
      finish(await onRetry());
      return;
    }
    const amount = normalizePositiveClp(draft.amount);
    const documentNumber = draft.documentNumber.trim();
    const nextErrors: FieldErrors = {};
    if (!client) nextErrors.clientId = `Selecciona un ${party}.`;
    if (!documentNumber) nextErrors.documentNumber = payable ? "Ingresa el número de la factura." : "Ingresa el número del documento.";
    else if (Array.from(documentNumber).length > 200) nextErrors.documentNumber = "Ingresa hasta 200 caracteres.";
    if (!amount) nextErrors.amount = "Ingresa un monto mayor que cero, sin separador de miles y con hasta dos decimales.";
    if (!draft.dueOn || draft.dueOn === "incomplete") nextErrors.dueOn = "Ingresa una fecha de vencimiento válida.";
    setErrors(nextErrors);
    if (!client || !amount || Object.keys(nextErrors).length) {
      setFeedback(payable ? "Revisa los campos señalados antes de registrar la factura." : "Revisa los campos señalados antes de registrar el documento.");
      return;
    }
    finish(await onSubmit({ clientId: client.id, ...(job && { jobId: job.id }), documentNumber, amount, dueOn: draft.dueOn }));
  }

  function finish(result: DocumentSubmissionResult) {
    if (typeof result === "string") {
      setFeedback(result || (payable ? "No se pudo registrar la factura. Revisa los datos e inténtalo de nuevo." : "No se pudo registrar el documento. Revisa los datos e inténtalo de nuevo."));
      return;
    }
    if (result?.status === "rejected") {
      if (result.resetSelection === "client") {
        setSelection({});
        onClientChange?.("");
      } else if (result.resetSelection === "job") {
        setSelection(current => ({ ...current, job: undefined }));
      }
      setErrors(result.fields ?? {});
      setFeedback(result.message);
      return;
    }
    setFeedback("");
    if (result?.status === "uncertain") return;
    setDraft(emptyDraft);
    setSelection({});
    onClientChange?.("");
  }

  return (
    <form aria-label={payable ? "Registrar factura por pagar" : "Registrar documento de cobro"} noValidate onSubmit={submit}
      className="grid min-w-0 gap-4 rounded-xl border border-separator bg-surface p-4 sm:grid-cols-2">
      <div className="grid min-w-0 gap-2">
        <EntrySelect label={payable ? "Proveedor" : "Cliente"} options={clients} selected={client} required
          error={errors.clientId} disabled={locked}
          placeholder={clients.length || clientFeedback ? `Selecciona un ${party}` : `Sin ${payable ? "proveedores" : "clientes"} disponibles`}
          onChange={changeClient} />
        {clientFeedback}
        {clientPagination}
      </div>
      {!payable && <div className="grid min-w-0 gap-2">
        <EntrySelect label="Obra (opcional)" options={jobs} selected={job} error={errors.jobId} disabled={locked}
          placeholder={!client ? "Selecciona primero un cliente" : jobs.length || jobFeedback ? "Sin obra asociada" : "Este cliente no tiene obras"}
          onChange={changeJob} />
        {jobFeedback}
        {jobPagination}
        {job && <Button type="button" variant="secondary" className="min-h-11 justify-self-start" isDisabled={locked}
          onPress={() => changeJob()}>Quitar obra</Button>}
      </div>}
      {payable && <p className="text-sm text-muted self-center">Usa el número de una factura registrada en la recepción de compras.</p>}
      <LabeledField label={`Número de ${document}`} name="documentNumber" value={draft.documentNumber}
        onChange={value => update("documentNumber", value)} isRequired isDisabled={locked} error={errors.documentNumber}
        validationBehavior="aria" />
      <LabeledField label={payable ? "Monto de la factura (CLP)" : "Monto del documento (CLP)"} name="amount" inputMode="decimal" value={draft.amount}
        onChange={value => update("amount", value)} isRequired isDisabled={locked} error={errors.amount} validationBehavior="aria"
        hint="Hasta dos decimales, sin separador de miles." />
      <LabeledField label="Fecha de vencimiento" name="dueOn" type="date" value={draft.dueOn}
        onChange={value => update("dueOn", value)} isRequired isDisabled={locked} error={errors.dueOn} />
      {feedback && !uncertain && <p ref={notice} tabIndex={-1} role="alert" className="text-sm text-danger sm:col-span-2">{feedback}</p>}
      <Button type="submit" className="min-h-11 justify-self-start sm:col-span-2"
        isDisabled={sending || (!onRetry && !client && clients.length === 0)}>
        {sending ? "Registrando…" : onRetry ? "Reintentar el mismo envío" : `Registrar ${document}`}
      </Button>
      {sending && <p className="sr-only" role="status">Registrando {document}…</p>}
      {uncertain && <p ref={notice} tabIndex={-1} role="alert" className="text-sm text-danger sm:col-span-2">
        {payable ? "La factura pudo haberse registrado." : "El documento pudo haberse registrado."} Reintenta el mismo envío para confirmar el resultado.
      </p>}
    </form>
  );
}
