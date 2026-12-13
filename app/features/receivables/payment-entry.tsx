import { Button } from "@heroui/react";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { LabeledField } from "../../components/labeled-field";
import { exceedsClpBalance, normalizePositiveClp } from "./payment-amount";

export type PaymentSubmission = {
  documentId: string;
  date: string;
  amount: string;
  reference: string;
  idempotencyKey: string;
};

export type PaymentSubmissionResult =
  | { status: "confirmed" | "uncertain" }
  | { status: "rejected"; message: string; fields?: FieldErrors };

type Props = {
  documentId: string;
  documentLabel: string;
  payable?: boolean;
  remainingBalance: string;
  isDisabled?: boolean;
  onSubmit: (payment: PaymentSubmission) => Promise<PaymentSubmissionResult>;
  onLockedChange?: (locked: boolean) => void;
};

const emptyDraft = { date: "", amount: "", reference: "" };
type FieldErrors = Partial<Record<keyof typeof emptyDraft, string>>;

export function PaymentEntry({ documentId, documentLabel, remainingBalance, isDisabled, onSubmit, onLockedChange, payable = false }: Props) {
  const payment = payable ? "pago" : "abono";
  const headingId = useId();
  const [draft, setDraft] = useState(emptyDraft);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [feedback, setFeedback] = useState("");
  const [phase, setPhase] = useState<"editing" | "sending" | "uncertain" | "confirmed">("editing");
  const attempt = useRef<PaymentSubmission | null>(null);
  const sending = useRef(false);
  const confirmed = useRef(false);
  const notice = useRef<HTMLParagraphElement>(null);
  const locked = phase !== "editing";

  useLayoutEffect(() => {
    if (feedback || phase === "confirmed") notice.current?.focus();
  }, [feedback, phase]);

  function update(field: keyof typeof draft, value: string) {
    setDraft(current => ({ ...current, [field]: value }));
    setErrors(current => ({ ...current, [field]: undefined }));
    setFeedback("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || confirmed.current || (isDisabled && !attempt.current)) return;

    const retry = attempt.current;
    if (!retry) {
      const amount = normalizePositiveClp(draft.amount);
      const reference = draft.reference.trim();
      const nextErrors: FieldErrors = {};
      if (!draft.date || draft.date === "incomplete") nextErrors.date = "Ingresa una fecha válida.";
      if (!amount) nextErrors.amount = "Ingresa un monto mayor que cero, sin separador de miles y con hasta dos decimales.";
      else if (exceedsClpBalance(amount, remainingBalance)) nextErrors.amount = "El monto debe quedar dentro del saldo pendiente.";
      if (!reference) nextErrors.reference = `Ingresa la referencia del ${payment}.`;
      else if (Array.from(reference).length > 200) nextErrors.reference = "Ingresa hasta 200 caracteres.";

      setErrors(nextErrors);
      if (!amount || Object.keys(nextErrors).length) {
        setFeedback(`Revisa los campos señalados antes de registrar el ${payment}.`);
        return;
      }
      attempt.current = { documentId, date: draft.date, amount, reference, idempotencyKey: crypto.randomUUID() };
    }

    sending.current = true;
    setPhase("sending");
    setFeedback("");
    if (!retry) onLockedChange?.(true);

    let result: PaymentSubmissionResult;
    try {
      result = await onSubmit(attempt.current!);
    } catch {
      result = { status: "uncertain" };
    }
    sending.current = false;

    if (result.status === "uncertain") {
      setPhase("uncertain");
      setFeedback(`El ${payment} pudo haberse registrado. Reintenta el mismo envío para confirmar el resultado.`);
      return;
    }

    attempt.current = null;
    confirmed.current = result.status === "confirmed";
    setPhase(confirmed.current ? "confirmed" : "editing");
    if (result.status === "rejected") {
      setFeedback(result.message);
      setErrors(result.fields ?? {});
    }
    onLockedChange?.(false);
  }

  return (
    <form aria-labelledby={headingId} className="grid min-w-0 gap-4 rounded-xl border border-separator bg-surface p-4"
      noValidate onSubmit={submit}>
      <h2 id={headingId} className="font-semibold wrap-anywhere">{documentLabel}</h2>
      <LabeledField label={`Fecha del ${payment}`} name="date" type="date" value={draft.date}
        onChange={value => update("date", value)} isDisabled={locked} isRequired error={errors.date} />
      <LabeledField label={`Monto del ${payment} (CLP)`} name="amount" inputMode="decimal" value={draft.amount}
        onChange={value => update("amount", value)} isDisabled={locked} isRequired error={errors.amount}
        validationBehavior="aria" hint="Hasta dos decimales, sin separador de miles." />
      <LabeledField label="Referencia" name="reference" value={draft.reference}
        onChange={value => update("reference", value)} isDisabled={locked} isRequired error={errors.reference}
        validationBehavior="aria" />
      {feedback && <p role="alert" ref={notice} tabIndex={-1} className="text-sm text-danger">{feedback}</p>}
      {phase === "confirmed"
        ? <p role="status" ref={notice} tabIndex={-1} className="text-sm text-success">{payable ? "Pago registrado." : "Abono registrado."}</p>
        : <Button type="submit" className="min-h-11 justify-self-start" isDisabled={phase === "sending" || (phase === "editing" && isDisabled)}>
          {phase === "sending" ? "Registrando…" : phase === "uncertain" ? "Reintentar el mismo envío" : `Registrar ${payment}`}
        </Button>}
      {phase === "sending" && <p className="sr-only" role="status">Registrando {payment}…</p>}
    </form>
  );
}
