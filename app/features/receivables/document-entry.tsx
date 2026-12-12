import { Button, FieldError, Label, ListBox, Select } from "@heroui/react";
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LabeledField } from "../../components/labeled-field";
import { normalizePositiveClp } from "./payment-amount";

export type NewReceivable = { clientId: string; jobId?: string; documentNumber: string; amount: string; dueOn: string };

type Choice = { id: string; label: string };
export type DocumentSubmissionResult = string | void
  | { status: "uncertain" }
  | { status: "rejected"; message: string; fields?: FieldErrors };
type Props = {
  clients: (Choice & { jobs?: Choice[] })[];
  onSubmit: (document: NewReceivable) => DocumentSubmissionResult | Promise<DocumentSubmissionResult>;
  onClientChange?: (clientId: string) => void;
  jobs?: Choice[];
  clientFeedback?: ReactNode;
  jobFeedback?: ReactNode;
  onRetry?: () => Promise<DocumentSubmissionResult>;
  sending?: boolean;
};

const emptyDraft = { clientId: "", jobId: "", documentNumber: "", amount: "", dueOn: "" };
type Field = keyof typeof emptyDraft;
type FieldErrors = Partial<Record<Field, string>>;

function EntrySelect({ label, options, value, onChange, error, required, placeholder, disabled }: {
  label: string; options: Choice[]; value: string; onChange: (value: string) => void;
  error?: string; required?: boolean; placeholder: string; disabled: boolean;
}) {
  return <Select fullWidth value={value || null} isRequired={required} validationBehavior="aria"
    isInvalid={Boolean(error)} isDisabled={disabled || options.length === 0} placeholder={placeholder}
    onChange={key => { if (typeof key === "string") onChange(key); }}>
    <Label>{label}</Label>
    <Select.Trigger className="min-h-11 border border-(--field-border)">
      <Select.Value className="wrap-anywhere" /><Select.Indicator />
    </Select.Trigger>
    {error && <FieldError>{error}</FieldError>}
    <Select.Popover>
      <ListBox items={options}>{option =>
        <ListBox.Item id={option.id} textValue={option.label} className="whitespace-normal wrap-anywhere">
          {option.label}<ListBox.ItemIndicator />
        </ListBox.Item>}
      </ListBox>
    </Select.Popover>
  </Select>;
}

export function DocumentEntry({
  clients, onSubmit, onClientChange, jobs: loadedJobs, clientFeedback, jobFeedback, onRetry, sending,
}: Props) {
  const [draft, setDraft] = useState(emptyDraft);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [feedback, setFeedback] = useState("");
  const notice = useRef<HTMLParagraphElement>(null);
  const client = clients.find(option => option.id === draft.clientId);
  const jobs = loadedJobs ?? client?.jobs ?? [];
  const uncertain = Boolean(onRetry);
  const locked = Boolean(sending || uncertain);
  const job = jobs.find(option => option.id === draft.jobId);

  useLayoutEffect(() => {
    if (feedback || uncertain) notice.current?.focus();
  }, [feedback, uncertain]);

  function update(field: Field, value: string) {
    setDraft(current => field === "clientId"
      ? { ...current, clientId: value, jobId: "" }
      : { ...current, [field]: value });
    setErrors(current => ({ ...current, [field]: undefined, ...(field === "clientId" && { jobId: undefined }) }));
    setFeedback("");
    if (field === "clientId") onClientChange?.(value);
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
    if (!client) nextErrors.clientId = "Selecciona un cliente.";
    if (draft.jobId && !job) nextErrors.jobId = "Selecciona una obra del cliente o quita la asociación.";
    if (!documentNumber) nextErrors.documentNumber = "Ingresa el número del documento.";
    else if (Array.from(documentNumber).length > 200) nextErrors.documentNumber = "Ingresa hasta 200 caracteres.";
    if (!amount) nextErrors.amount = "Ingresa un monto mayor que cero, sin separador de miles y con hasta dos decimales.";
    if (!draft.dueOn || draft.dueOn === "incomplete") nextErrors.dueOn = "Ingresa una fecha de vencimiento válida.";
    setErrors(nextErrors);
    if (!client || !amount || Object.keys(nextErrors).length) {
      setFeedback("Revisa los campos señalados antes de registrar el documento.");
      return;
    }
    finish(await onSubmit({ clientId: client.id, ...(job && { jobId: job.id }), documentNumber, amount, dueOn: draft.dueOn }));
  }

  function finish(result: DocumentSubmissionResult) {
    if (typeof result === "string") {
      setFeedback(result || "No se pudo registrar el documento. Revisa los datos e inténtalo de nuevo.");
      return;
    }
    if (result?.status === "rejected") {
      setErrors(result.fields ?? {});
      setFeedback(result.message);
      return;
    }
    setFeedback("");
    if (result?.status === "uncertain") return;
    setDraft(emptyDraft);
    onClientChange?.("");
  }

  return (
    <form aria-label="Registrar documento de cobro" noValidate onSubmit={submit}
      className="grid min-w-0 gap-4 rounded-xl border border-separator bg-surface p-4 sm:grid-cols-2">
      <div className="grid min-w-0 gap-2">
        <EntrySelect label="Cliente" options={clients} value={client?.id ?? ""} required
          error={errors.clientId} disabled={locked}
          placeholder={clients.length ? "Selecciona un cliente" : "Sin clientes disponibles"}
          onChange={value => update("clientId", value)} />
        {clientFeedback}
      </div>
      <div className="grid min-w-0 gap-2">
        <EntrySelect label="Obra (opcional)" options={jobs} value={job?.id ?? ""} error={errors.jobId} disabled={locked}
          placeholder={!client ? "Selecciona primero un cliente" : jobs.length || jobFeedback ? "Sin obra asociada" : "Este cliente no tiene obras"}
          onChange={value => update("jobId", value)} />
        {jobFeedback}
        {draft.jobId && <Button variant="secondary" className="min-h-11 justify-self-start" isDisabled={locked}
          onPress={() => update("jobId", "")}>Quitar obra</Button>}
      </div>
      <LabeledField label="Número de documento" name="documentNumber" value={draft.documentNumber}
        onChange={value => update("documentNumber", value)} isRequired isDisabled={locked} error={errors.documentNumber}
        validationBehavior="aria" />
      <LabeledField label="Monto del documento (CLP)" name="amount" inputMode="decimal" value={draft.amount}
        onChange={value => update("amount", value)} isRequired isDisabled={locked} error={errors.amount} validationBehavior="aria"
        hint="Hasta dos decimales, sin separador de miles." />
      <LabeledField label="Fecha de vencimiento" name="dueOn" type="date" value={draft.dueOn}
        onChange={value => update("dueOn", value)} isRequired isDisabled={locked} error={errors.dueOn} />
      {feedback && !uncertain && <p ref={notice} tabIndex={-1} role="alert" className="text-sm text-danger sm:col-span-2">{feedback}</p>}
      <Button type="submit" className="min-h-11 justify-self-start sm:col-span-2"
        isDisabled={sending || (!onRetry && clients.length === 0)}>
        {sending ? "Registrando…" : onRetry ? "Reintentar el mismo envío" : "Registrar documento"}
      </Button>
      {sending && <p className="sr-only" role="status">Registrando documento…</p>}
      {uncertain && <p ref={notice} tabIndex={-1} role="alert" className="text-sm text-danger sm:col-span-2">
        El documento pudo haberse registrado. Reintenta el mismo envío para confirmar el resultado.
      </p>}
    </form>
  );
}
